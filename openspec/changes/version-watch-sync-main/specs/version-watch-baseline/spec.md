# Spec Delta

## Purpose

Defines where a version-watch run takes its tracked BookOrbit baseline from, what a routine run may write, and how the cron wrapper is configured.

## ADDED Requirements

### Requirement: Every run uses origin/main's baseline

Before running the detector, the cron wrapper SHALL fetch `main` from `origin` into the cron-only checkout and move that checkout to exactly `origin/main` (detached, with local modifications discarded), and SHALL verify that `HEAD` equals `origin/main`. The detector SHALL then run from that checkout, so both the detector code and `.bookorbit-version-watch.json` are `origin/main`'s.

#### Scenario: Stale checkout is brought to origin/main

- **WHEN** the checkout is on a local branch behind `origin/main` whose state file has an older `trackedVersion` (e.g. `v3.10.0`) than `origin/main`'s (`v3.12.0`), with an uncommitted edit to the state file
- **THEN** after the sync step `HEAD` equals `origin/main`, the checkout is detached, and the state file's `trackedVersion` is `v3.12.0`

#### Scenario: Sync failure fails the run loudly

- **WHEN** the fetch, checkout, reset or verification fails
- **THEN** the wrapper logs an error naming the failed step, exits non-zero, and does not run the detector

### Requirement: Routine runs create no commits

The wrapper SHALL NOT pass `--commit` to the detector. A routine run SHALL leave the checkout's `HEAD` at `origin/main`; `lastCheckedAt` and `lastCheckedVersion` are written to disk only. `trackedVersion` SHALL change only through the gap-audit task's own reviewed change.

#### Scenario: A routine run adds no commits

- **WHEN** the sync step runs and the detector runs with the wrapper's arguments
- **THEN** the number of commits reachable from `HEAD` is unchanged and `HEAD` still equals `origin/main`

### Requirement: Wrapper contract is preserved

The wrapper SHALL run under `set -euo pipefail`, SHALL take the last stdout line of the detector as its single JSON result, SHALL create an audit task only when `gapAuditNeeded` is `true`, and SHALL use the idempotency key `bookorbit-audit-<latestVersion>`.

#### Scenario: No new release

- **WHEN** the detector reports `gapAuditNeeded: false`
- **THEN** the wrapper logs that there is nothing to do and exits 0 without creating a task

### Requirement: Wrapper target is configurable with deployed defaults

The wrapper SHALL default `SSH_ALIAS` to `pc` and `WIN_REPO_PATH` to the cron-only worktree path, and SHALL let `BOOKORBIT_SSH_ALIAS` and `BOOKORBIT_WIN_REPO_PATH` override them.

#### Scenario: Overrides apply

- **WHEN** `BOOKORBIT_SSH_ALIAS=other` and `BOOKORBIT_WIN_REPO_PATH=/x/y` are set
- **THEN** the remote commands target alias `other` and path `/x/y`
