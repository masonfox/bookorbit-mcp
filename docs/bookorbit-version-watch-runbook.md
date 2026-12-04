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
       -> ssh win: check-bookorbit-version.mts (in the bookorbit-mcp repo)
            -> no new release: under --commit, commits the routine check-in to
               .bookorbit-version-watch.json (lastCheckedAt/lastCheckedVersion; only
               that file, and no commit when it is unchanged), prints
               {gapAuditNeeded: false, ...} as JSON, exits 0
            -> new release found: commits updated .bookorbit-version-watch.json
               (only that file), prints {gapAuditNeeded: true, latestVersion, ...}
               as JSON
       -> wrapper parses that JSON; if gapAuditNeeded:
            -> hermes kanban create (assignee: dev, idempotent per version)
                 -> "Audit bookorbit-mcp vs BookOrbit vX.Y.Z API" runs under dev's own
                    sdlc skill (own worktree, commit-as-you-go, Multi Review)
                 -> produces docs/coverage-review-*.md, bumps trackedVersion
                 -> opens a separate "implement fixes" task if gaps were found
                    (same split as the existing t_a9ae06a2 -> t_e4be1e04)
```

Two scripts, each committed to the bookorbit-mcp repo:

| Script                                | Runs on                     | Job                                                                         |
| ------------------------------------- | --------------------------- | --------------------------------------------------------------------------- |
| `scripts/check-bookorbit-version.mts` | windows-pc, inside the repo | Detect + record state only                                                  |
| `scripts/bookorbit-version-cron.sh`   | Mac mini                    | Orchestrate: SSH to run the check, parse its result, create the kanban task |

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
(committed to git, so the baseline travels with the repo and has history):

```json
{
  "trackedVersion": "v3.11.0",
  "trackedAt": "2026-12-01",
  "trackedNote": "Matches docs/coverage-review-2026-12.md's Outcome section ...",
  "lastCheckedAt": "2026-12-01T19:15:30.143Z",
  "lastCheckedVersion": "v3.11.0",
  "lastGapAuditTaskId": null,
  "lastGapAuditCreatedAt": null
}
```

`trackedVersion` is the version the MCP has actually been _evaluated_ against (matches
`docs/coverage-review-2026-12.md`'s Outcome section today: v3.11.0). It is NOT the same as
the MCP's own `SERVER_VERSION` (`src/version.ts`, currently `0.4.0-fox.2`) — that's the MCP
package version, unrelated to which BookOrbit release it's been checked against. A gap-audit
task is responsible for bumping `trackedVersion` once it lands its review, in the same commit
as the new `docs/coverage-review-*.md` — never bump it any other way, or the tracking
silently goes stale again.

**Expected result for the checked-in baseline**: the committed state file already tracks
`v3.11.0` (the v3.11 audit landed as `docs/coverage-review-2026-12.md`), so while
`v3.11.0` is BookOrbit's latest release a run reports `gapAuditNeeded: false` and creates
no audit task; it only updates `lastCheckedAt`/`lastCheckedVersion`.

**Safe detection-only check**: in a scratch copy of the repo (for example a throwaway
`git worktree`), run `npm ci` there first (a fresh worktree has no `node_modules`, so
`tsx` is missing), set `trackedVersion` lower (e.g. `v3.10.0`) and run
`node --import tsx scripts/check-bookorbit-version.mts` **without** `--commit`. Expect
`"gapAuditNeeded": true` on stdout, then discard the scratch copy. Never commit the lowered
baseline. Do not run `bookorbit-version-cron.sh` for this: it hardcodes the main Windows
clone, always passes `--commit`, and submits a real kanban task. End-to-end task creation is
only exercised by a real BookOrbit release (or by a disposable, edited copy of the wrapper
pointed at a scratch path and a test task sink, which this repo does not provide).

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

- `scripts/check-bookorbit-version.mts` — detector + state-file writer, runs on windows-pc.
- `scripts/bookorbit-version-cron.sh` — cron entrypoint, runs on the Mac mini, SSHes out.
- `.bookorbit-version-watch.json` — tracked-baseline state. Seeded at `v3.10.0`/2026-11-27;
  it now tracks `v3.11.0`, advanced after the 2026-12 coverage review
  (`docs/coverage-review-2026-12.md`).
- `docs/bookorbit-version-watch-runbook.md` — this file.

## Handoff to ops: what's left to schedule

This task (dev) designed and committed the above; it does **not** register the cron job —
that is explicitly a separate ops task (kanban `t_111c6c27`, already queued and parented on
this one). Ops needs only:

1. A weekly launchd job on the **Mac mini** (user `masonfox`) running
   `scripts/bookorbit-version-cron.sh`. That wrapper must execute ON the Mac mini (it calls
   the local `hermes` CLI and reads the shared `kanban.db`), so it needs to exist on the Mac
   mini's filesystem — only `check-bookorbit-version.mts` runs remotely, reached over the
   existing `ssh win` alias from inside the wrapper. Either keep a thin Mac-mini-side clone
   of bookorbit-mcp (so the wrapper updates with `git pull` like any other script) or copy
   just this one file to e.g. `~/.hermes/profiles/dev/scripts/bookorbit-version-cron.sh`.
   Pick whichever ops already has a convention for — that's an ops implementation detail,
   not a dev design decision.
2. Confirm SSH alias `win` works non-interactively from whatever user/context launchd runs
   as (it already does for this agent; launchd's environment can differ from an interactive
   shell's — verify key-based auth still succeeds under launchd specifically).
3. Point `BOOKORBIT_VERSION_WATCH_LOG` (or accept the default
   `~/Library/Logs/bookorbit-version-watch.log`) at wherever ops' log-review convention
   expects it, and wire the "non-zero exit" signal into whatever alerting ops uses for other
   launchd jobs.
4. Run it once manually (`bash bookorbit-version-cron.sh`) before trusting the schedule, per
   `t_111c6c27`'s own acceptance criteria. Because the checked-in state file already tracks
   `v3.11.0`, a manual run while `v3.11.0` is BookOrbit's latest release should exit 0, print
   a JSON line with `"gapAuditNeeded": false`, append a log entry, create **no** kanban task,
   and leave only a routine state-file commit (`lastCheckedAt`/`lastCheckedVersion`) on the
   main Windows clone. That verifies SSH, the detector and the state-file commit; end-to-end
   audit-task creation is first exercised by the next real BookOrbit release.
5. Suggested cadence: weekly, e.g. `Sun 09:00 America/New_York` — no BookOrbit-specific
   reason for a different day/time; pick whatever fits the Mac mini's existing job calendar.
