# Proposal

## Why

The weekly BookOrbit version-watch cron never sees a baseline advance. `origin/main` already carries the detector (PR #3) and `.bookorbit-version-watch.json` with `trackedVersion: v3.12.0` (PR #7, the v3.12 audit's step 4). But the cron runs the detector inside a dedicated local worktree (`C:/Users/Mason Fox/orca/workspaces/bookorbit-mcp/bookorbit-version-watch`, branch `bookorbit-version-watch`, HEAD `2798f9b`, 109 commits behind `origin/main`). That checkout is never updated, so its state file still says `v3.10.0`, and every run reports `gapAuditNeeded: true` against a baseline that main moved past long ago. The wrapper's `--commit` makes it worse: each run adds a local-only check-in commit to that branch, so the worktree drifts further from `origin/main` and can never fast-forward cleanly.

A second, smaller drift: the repo copy of `scripts/bookorbit-version-cron.sh` hardcodes `SSH_ALIAS="win"` and the main Windows clone path, while the copy deployed on the Mac mini uses `pc` and the dedicated worktree. The repo copy cannot be deployed as-is.

## What Changes

- **Sync before every run.** `scripts/bookorbit-version-cron.sh` brings the dedicated, cron-only worktree to `origin/main` over SSH before running the detector: `git fetch origin +refs/heads/main:refs/remotes/origin/main`, `git checkout --force --detach origin/main`, `git reset --hard origin/main`, then checks that `HEAD` equals `origin/main`. Both the detector script and its state file are therefore exactly main's. Any failure in that sequence fails the run loudly (logged, non-zero exit) and no detector runs against a stale baseline.
- **No routine commits.** The wrapper no longer passes `--commit`. `lastCheckedAt`/`lastCheckedVersion` are written to disk only and are discarded by the next run's reset. `trackedVersion` still advances only through the audit task's own PR (step 4 of the task body, unchanged).
- **Configurable, deployable wrapper.** `SSH_ALIAS` and `WIN_REPO_PATH` default to the Mac-mini-deployed values (`pc`, the dedicated worktree path) and can be overridden with `BOOKORBIT_SSH_ALIAS` and `BOOKORBIT_WIN_REPO_PATH`. The wrapper is split into functions and only runs `main` when executed, so tests can source it.
- **Tests.** A synthetic bare-origin + stale-clone fixture proves the sync step moves a stale checkout to `origin/main`'s baseline, that a failed fetch fails loudly, and that the routine detector command creates no commits.
- **Docs.** `docs/bookorbit-version-watch-runbook.md` drops the "commits straight to main" / main-clone wording and documents the sync step and why it exists. The detector's header comment no longer says the wrapper passes `--commit`.

No **BREAKING** changes to the wrapper's contract: the detector still prints one JSON line, `gapAuditNeeded` handling and the `bookorbit-audit-<version>` idempotency key are unchanged, and the script still runs under `set -euo pipefail`.

## Capabilities

### New Capabilities

- `version-watch-baseline`: where a version-watch run takes its tracked baseline from, and what a routine run may write.

### Modified Capabilities

<!-- None. No existing spec covers the version watch. -->

## Impact

- **Code:** `scripts/bookorbit-version-cron.sh` (sync step, no `--commit`, env-overridable target, sourceable functions), `scripts/check-bookorbit-version.mts` (doc comment only).
- **Tests:** new `test/version-watch-cron.test.ts`.
- **Docs:** `docs/bookorbit-version-watch-runbook.md`.
- **Deployment:** the Mac mini copy (`~/.hermes/profiles/ops/scripts/bookorbit-version-cron.sh`) should be replaced with the repo copy once merged; with the new defaults it needs no edits. Existing local-only commits on the `bookorbit-version-watch` branch stay on that branch ref; the worktree is detached from it, not deleting it.
- **Dependencies:** none.
