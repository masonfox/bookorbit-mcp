# BookOrbit version-watch runbook

Weekly automation that detects a new BookOrbit release, and — only when one is found —
opens a dev task to re-run the API coverage audit against bookorbit-mcp. This document is
the full spec: ops should be able to wire the cron job from this file alone, with no further
design decisions.

Owns: dev (Mason's EM bot). Implements: the automatable half of
[the manual coverage-review process](./coverage-review-2026-11.md). Scheduling (the actual
cron/launchd registration) is a separate ops task — see "Handoff to ops" below.

## Why this exists

BookOrbit (github.com/bookorbit/bookorbit) ships fast — multiple releases a month, each a
GitHub Release with a semver tag (`v3.11.0` as of 2026-11-30). bookorbit-mcp tracks a single
BookOrbit version at a time (recorded in `docs/coverage-review-*.md` and in
`src/admin-routes.json`'s generation comment); every release after that baseline is a
potential source of silent drift — new endpoints the MCP doesn't expose, or changed response
shapes that break existing tools. `docs/coverage-review-2026-11.md` is the existing proof:
it already found three such breakages (App Attest guards, provider ID limits, a stale
pinned-version claim) between v3.2.0 and v3.9.0.

This workflow's job is only step 1 of that process — **notice** a baseline becoming
outdated — automated enough that a human never has to remember to check. The actual
diffing/judgment work (step 2) stays with a coding agent, same as the manual review that
produced `docs/coverage-review-2026-11.md`.

## Pipeline

```
cron/launchd (Mac mini, weekly)
  -> bookorbit-version-cron.sh
       -> ssh pc: sync the cron-only worktree to origin/main
            (git fetch origin main; checkout --force --detach refs/remotes/origin/main;
             reset --hard refs/remotes/origin/main; check HEAD == origin/main)
            -> any failure: log ERROR, exit non-zero, detector NOT run
       -> ssh pc: check-bookorbit-version.mts (in that worktree, no --commit)
            -> reads origin/main's .bookorbit-version-watch.json, writes
               lastCheckedAt/lastCheckedVersion to disk only (never committed;
               the next sync discards it), prints one JSON line, exits 0
               ({gapAuditNeeded: false|true, latestVersion, ...})
       -> wrapper parses that JSON; if gapAuditNeeded:
            -> hermes kanban create (assignee: dev, idempotent per version)
                 -> "Audit bookorbit-mcp vs BookOrbit vX.Y.Z API" runs under dev's own
                    sdlc skill (own worktree, commit-as-you-go, Multi Review)
                 -> produces docs/coverage-review-*.md, bumps trackedVersion
                 -> opens a separate "implement fixes" task if gaps were found
                    (same split as the existing t_a9ae06a2 -> t_e4be1e04)
```

Two scripts, each committed to the bookorbit-mcp repo:

| Script                                | Runs on                                   | Job                                                                                            |
| ------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `scripts/check-bookorbit-version.mts` | windows-pc, inside the cron-only worktree | Detect + record state on disk only                                                             |
| `scripts/bookorbit-version-cron.sh`   | Mac mini                                  | Orchestrate: SSH to sync the worktree, run the check, parse its result, create the kanban task |

### 0. Baseline sync: why every run starts from origin/main

The detector reads `.bookorbit-version-watch.json` next to itself, so the checkout it runs in
decides the baseline. The cron runs in a **dedicated, cron-only worktree** on the Windows PC
(`C:/Users/Mason Fox/orca/workspaces/bookorbit-mcp/bookorbit-version-watch`), not in a
developer clone. Earlier versions of the wrapper never updated that worktree and ran the
detector with `--commit`, so the worktree's local branch kept the v3.10.0 baseline and grew a
local-only check-in commit every week, while `origin/main` had moved on to v3.12.0 through
the audit PRs. Every run then reported a gap against a baseline main had already passed.

Now the wrapper first runs, each as its own `ssh` call,
`git -C "<worktree>" --git-dir=.git --work-tree=. fetch origin +refs/heads/main:refs/remotes/origin/main`,
`checkout --force --detach refs/remotes/origin/main`, `reset --hard refs/remotes/origin/main`,
and `rev-parse HEAD refs/remotes/origin/main` (the hashes must match). The fully qualified ref
cannot be shadowed by a local branch or tag named `origin/main`. The detector code and the
state file are therefore exactly `origin/main`'s on every run. Consequences:

- **The worktree is cron-only.** Any local edit in it is discarded by the next run. Don't
  develop there.
- **Routine runs commit nothing.** The wrapper does not pass `--commit`, so
  `lastCheckedAt`/`lastCheckedVersion` exist only on disk until the next sync discards them;
  the run log is the record of each check. `trackedVersion` advances only when the audit task
  merges its own PR (task body step 4).
- **A failed sync fails the run.** If the fetch, checkout, reset or `rev-parse` command
  fails, the wrapper logs `ERROR: sync step failed: ...`; if `rev-parse` succeeds but HEAD is
  not `origin/main`, it logs `ERROR: sync check failed: ...`. Either way it exits non-zero and
  does not run the detector, rather than reporting against a possibly stale baseline.
- **Old local commits are not deleted.** `--detach` leaves the worktree's old
  `bookorbit-version-watch` branch ref (with its local-only check-ins) untouched; delete it by
  hand once no longer wanted.
- **Dependencies are not reinstalled.** The detector only needs `tsx`, already installed in
  the worktree. If main ever changes the detector's dependencies, the run fails loudly; run
  `npm ci` in the worktree once.

The plain `git -C "<path>" --git-dir=.git --work-tree=. ...` command lines parse the same in
cmd, PowerShell and bash, so the sync does not depend on the PC's default SSH shell. The
explicit `--git-dir=.git` means a path without its own `.git` fails the sync instead of git
walking up to an enclosing repository; `.git` may be a file, as in a linked worktree.

**Configuration.** `BOOKORBIT_SSH_ALIAS` (default `pc`) and `BOOKORBIT_WIN_REPO_PATH`
(default the worktree path above) select the target; the defaults are the Mac mini
deployment's values, so the repo copy deploys unchanged. The path may contain only letters,
digits, spaces and `_ . / : -`, with forward slashes (no quotes, `$`, `%`, `&`, `[`, `~` or
backslashes, which the remote shells would interpret); the alias must start with a letter or
digit and contain only letters, digits and `. _ @ -`. Anything else fails the run before any
`ssh` call. `BOOKORBIT_VERSION_WATCH_LOG` and `HERMES_BIN` work as before.

### 1. Version detection signal

**Signal: GitHub Releases API**, `GET https://api.github.com/repos/bookorbit/bookorbit/releases/latest`
(unauthenticated; public repo; 60 req/hr limit is irrelevant at weekly cadence). Returns
`tag_name` (semver, e.g. `v3.11.0`), `html_url`, and `body` (release notes).

Rejected alternatives and why:

- **Changelog URL / release-notes page scrape** — BookOrbit's changelog is generated from
  the same GitHub Releases, so the API is the same data with none of the HTML-parsing
  fragility.
- **API version header on a live BookOrbit instance** — would require Mason's own BookOrbit
  server to already be on the new version, which defeats the purpose (we want to know
  _before_ upgrading whether the MCP will need work, not find out after).
- **`releases.atom` feed** — kept as the documented fallback inside
  `check-bookorbit-version.mts`'s error message for if/when the REST API starts
  rate-limiting; not used as the primary signal because it's XML and the REST API is already
  simple JSON.

**Tracked baseline**: `.bookorbit-version-watch.json` at the bookorbit-mcp repo root
(committed to git, so the baseline travels with the repo and has history). The copy on
`origin/main` is authoritative; the cron always reads that copy (see section 0):

```json
{
  "trackedVersion": "v3.12.0",
  "trackedAt": "2026-12-05",
  "trackedNote": "Matches docs/coverage-review-2026-12-v3.12.md's Outcome section ...",
  "lastCheckedAt": "2026-12-05T23:55:00.000Z",
  "lastCheckedVersion": "v3.12.0",
  "lastGapAuditTaskId": "t_4743bd93",
  "lastGapAuditCreatedAt": null
}
```

`trackedVersion` is the version the MCP has actually been _evaluated_ against (matches
`docs/coverage-review-2026-12-v3.12.md`'s Outcome section today: v3.12.0). It is NOT the same as
the MCP's own `SERVER_VERSION` (`src/version.ts`, currently `0.4.0-fox.2`) — that's the MCP
package version, unrelated to which BookOrbit release it's been checked against. A gap-audit
task is responsible for bumping `trackedVersion` once it lands its review, in the same commit
as the new `docs/coverage-review-*.md` — never bump it any other way, or the tracking
silently goes stale again.

**Expected result for the checked-in baseline**: `origin/main`'s state file tracks
`v3.12.0` (the v3.12 audit landed as `docs/coverage-review-2026-12-v3.12.md`). While
`v3.12.0` is BookOrbit's latest release a run reports `gapAuditNeeded: false` and creates no
audit task; once a newer release exists (v3.13.0 as of 2026-12-18) it reports
`gapAuditNeeded: true` and opens one audit task for that version.

**Safe detection-only check**: in a scratch copy of the repo (for example a throwaway
`git worktree` at `origin/main`), run `npm ci` there first (a fresh worktree has no
`node_modules`, so `tsx` is missing), optionally set `trackedVersion` lower (e.g.
`v3.10.0`) and run `node --import tsx scripts/check-bookorbit-version.mts` **without**
`--commit`. Read the JSON line on stdout, then discard the scratch copy. Never commit a
lowered baseline. Do not run `bookorbit-version-cron.sh` for this: it resets its target
worktree and submits a real kanban task. The wrapper's sync step and task-creation contract
are covered offline by `test/version-watch-cron.test.ts`, which sources the wrapper and
replaces its SSH transport and `hermes` with local stubs.

### 2. What performs the API evaluation

**Not a script.** The evaluation (diffing BookOrbit's source between two tags, judging which
changes affect which MCP tools, writing the `docs/coverage-review-*.md` tables) requires the
same kind of judgment a coding agent brings to the existing manual process — it is not a
mechanical diff. The weekly workflow's script only decides _whether_ an evaluation is needed;
the evaluation itself runs as a normal dev-profile kanban task, executed under the `dev` bot's
existing `sdlc` skill (its own worktree/branch, commit-as-you-go, Multi Review loop), exactly
like the already-running audit task `t_a9ae06a2`.

The created task's body (see `bookorbit-version-cron.sh`) gives the worker everything it
needs to run the same methodology as `docs/coverage-review-2026-11.md`: diff scope (source
checkout between tags, not just release notes), where the MCP's tool coverage lives
(`src/*-tools.ts`, `src/bookorbit-client.ts`), the output format (dated coverage-review doc
with Breakages/Gaps tables), the `scripts/generate-route-catalog.mts` refresh step, the
`.bookorbit-version-watch.json` bump, and — if gaps are found — to open a _separate_
follow-up "implement fixes" task rather than implementing on the same branch (mirrors the
existing `t_a9ae06a2` → `t_e4be1e04` split, keeping the audit-only task fast and reviewable on
its own).

### 3. Notification / trigger mechanism

**`hermes kanban create`** (the CLI, not an MCP tool call — this runs from a cron script with
no live agent attached), assignee `dev`, with `--idempotency-key bookorbit-audit-vX.Y.Z`. That
idempotency key is the retry/duplicate-run safety net: if the cron fires twice for the same
release (manual re-run, launchd retry after a flaky SSH), the second call returns the existing
task id instead of opening a duplicate.

No other notification channel is used. The task landing on the board, assigned to `dev`, _is_
the notification — Mason already gets visibility into dev's board per the standing EM
workflow, and dev's own escalation policy (routine progress is never pushed to Mason
out-of-band) applies to this task exactly as it would to any other.

## Files committed by this change

- `scripts/check-bookorbit-version.mts` — detector + on-disk state writer, runs on windows-pc
  in the cron-only worktree (its `--commit` flag is for manual use; the cron never passes it).
- `scripts/bookorbit-version-cron.sh` — cron entrypoint, runs on the Mac mini, SSHes out to
  sync the worktree to `origin/main` and run the detector.
- `.bookorbit-version-watch.json` — tracked-baseline state. Seeded at `v3.10.0`/2026-11-27;
  it now tracks `v3.12.0`, advanced by the v3.12 coverage review PR
  (`docs/coverage-review-2026-12-v3.12.md`).
- `test/version-watch.test.ts`, `test/version-watch-cron.test.ts` — offline tests.
- `docs/bookorbit-version-watch-runbook.md` — this file.

## Handoff to ops: what's left to schedule

This task (dev) designed and committed the above; it does **not** register the cron job —
that is explicitly a separate ops task (kanban `t_111c6c27`, already queued and parented on
this one). Ops needs only:

1. A weekly launchd job on the **Mac mini** (user `masonfox`) running
   `scripts/bookorbit-version-cron.sh`. That wrapper must execute ON the Mac mini (it calls
   the local `hermes` CLI and reads the shared `kanban.db`), so it needs to exist on the Mac
   mini's filesystem — only `git` and `check-bookorbit-version.mts` run remotely, reached
   over the `ssh pc` alias from inside the wrapper. The deployed copy lives at
   `~/.hermes/profiles/ops/scripts/bookorbit-version-cron.sh`; replace it with the repo copy
   whenever the wrapper changes. Its defaults already match the deployment, so no edits are
   needed (override with `BOOKORBIT_SSH_ALIAS` / `BOOKORBIT_WIN_REPO_PATH` if that changes).
2. Confirm SSH alias `pc` works non-interactively from whatever user/context launchd runs
   as (launchd's environment can differ from an interactive shell's — verify key-based auth
   still succeeds under launchd specifically), and that the cron-only worktree's `origin`
   remote can be fetched non-interactively on the PC (the sync step runs `git fetch`).
3. Point `BOOKORBIT_VERSION_WATCH_LOG` (or accept the default
   `~/Library/Logs/bookorbit-version-watch.log`) at wherever ops' log-review convention
   expects it, and wire the "non-zero exit" signal into whatever alerting ops uses for other
   launchd jobs. A failed sync logs `ERROR: sync step failed: ...` (a git command failed) or
   `ERROR: sync check failed: ...` (HEAD is not `origin/main` afterwards) and exits non-zero.
4. Run it once manually (`bash bookorbit-version-cron.sh`) before trusting the schedule, per
   `t_111c6c27`'s own acceptance criteria. Expect a `synced ... to origin/main (<sha>)` log
   line, then a JSON line whose `trackedVersion` is `origin/main`'s (`v3.12.0` today). With
   v3.13.0 released, it reports `"gapAuditNeeded": true` and creates (or, via the idempotency
   key, finds) the `bookorbit-audit-v3.13.0` task; when nothing newer exists it creates no
   task. Either way the worktree is left at `origin/main` with no new commits (only an
   on-disk state-file edit). That verifies SSH, the sync and the detector.
5. Suggested cadence: weekly, e.g. `Sun 09:00 America/New_York` — no BookOrbit-specific
   reason for a different day/time; pick whatever fits the Mac mini's existing job calendar.
