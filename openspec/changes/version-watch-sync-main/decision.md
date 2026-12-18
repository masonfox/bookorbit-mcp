# Decision

**Disposition: proceed.** Date: 2026-12-18.

## Decision record

The behaviour was decided by the coordinator before this change was written (brief `t9502`); this change records and implements it:

1. A version-watch run's baseline is always `origin/main`'s `.bookorbit-version-watch.json`. The wrapper syncs the cron-only worktree to `origin/main` over SSH (fetch, detached checkout, hard reset, HEAD check) before running the detector, so both the detector code and its state file are current. The alternative of reading the baseline via `git show origin/main:...` was rejected because it leaves the detector code stale (design decision 1).
2. Routine runs commit nothing: the wrapper no longer passes `--commit`. `lastCheckedAt`/`lastCheckedVersion` stay on disk only. `trackedVersion` is bumped only by the audit task's own PR (task body step 4, unchanged).
3. The wrapper keeps its contract (single JSON line, `gapAuditNeeded` handling, `bookorbit-audit-<version>` key, `set -euo pipefail`) and a failed sync fails the run loudly.
4. `SSH_ALIAS`/`WIN_REPO_PATH` default to the deployed Mac mini values and are overridable via `BOOKORBIT_SSH_ALIAS`/`BOOKORBIT_WIN_REPO_PATH`.
5. The runbook documents the sync step and drops the main-clone wording.

Assumptions made without asking (per the brief's no-questions rule): the dedicated worktree is cron-only, so discarding its local edits is safe; the remote SSH shell accepts plain `git -C "<path>" ...` command lines (true for cmd, PowerShell and bash); no `npm ci` per run (design decision 4).

## Acceptance criteria

- AC1: Given a checkout on a local branch behind `origin/main` whose state file says `trackedVersion: v3.10.0` (plus an uncommitted state-file edit), the wrapper's sync step leaves `HEAD == origin/main`, detached, with `trackedVersion: v3.12.0` from `origin/main`.
- AC2: If the sync step's fetch fails (e.g. unreachable origin), the step returns non-zero, logs an `ERROR` line naming the step, and `main` exits non-zero without running the detector.
- AC3: The detector command the wrapper sends contains no `--commit`, and a routine run (sync + detector with the wrapper's arguments) creates no commits and leaves `HEAD == origin/main`.
- AC4: The wrapper still runs under `set -euo pipefail`, uses the last stdout line as the JSON result, creates a task only for `gapAuditNeeded: true`, and uses idempotency key `bookorbit-audit-<latestVersion>`; sourcing the wrapper runs nothing.
- AC5: Defaults are `SSH_ALIAS=pc` and `WIN_REPO_PATH=C:/Users/Mason Fox/orca/workspaces/bookorbit-mcp/bookorbit-version-watch`; `BOOKORBIT_SSH_ALIAS`/`BOOKORBIT_WIN_REPO_PATH` override them.
- AC6: `docs/bookorbit-version-watch-runbook.md` documents the sync step and why, and no longer says the cron uses the main clone or commits to main.
- AC7: A dry run of the detector on a checkout synced from `origin/main` reports `trackedVersion: v3.12.0` and GitHub's current `latestVersion`.
- AC8: `npm ci`, `format:check`, `lint`, `typecheck`, `test`, `build` all pass.

## Test plan

| AC  | Verification                                                                                                                                                                                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AC1 | `test/version-watch-cron.test.ts` → "sync brings a stale checkout to origin/main's baseline" (fails on the old wrapper: no `sync_checkout`).                                                                                                                         |
| AC2 | `test/version-watch-cron.test.ts` → "a failed fetch fails the sync loudly" and "main stops before the detector when the sync fails".                                                                                                                                 |
| AC3 | `test/version-watch-cron.test.ts` → "the routine detector command never commits" (asserts no `--commit`, then runs the detector in the synced fixture against a stub releases endpoint and checks commit count and HEAD; fails on the old wrapper's `--commit`). |
| AC4 | `test/version-watch-cron.test.ts` → "sourcing the wrapper runs nothing" and "a gapAuditNeeded result creates one idempotent task" / "no task without a gap" (stubbed `remote_exec` and `hermes`); plus `bash -n`.                                                    |
| AC5 | `test/version-watch-cron.test.ts` → "target defaults match the deployed copy and env overrides them".                                                                                                                                                               |
| AC6 | Manual review of the runbook diff; `grep -n "commits straight to main\|MAIN clone" docs/bookorbit-version-watch-runbook.md scripts/bookorbit-version-cron.sh` returns nothing.                                                                                       |
| AC7 | Dry run recorded in the final report (real GitHub API output).                                                                                                                                                                                                      |
| AC8 | Local CI run recorded in tasks.md and the final report.                                                                                                                                                                                                             |
