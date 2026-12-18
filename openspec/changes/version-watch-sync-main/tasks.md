# Tasks

## 1. Baseline

- [ ] 1.1 Run `npm ci`, then the five CI checks on the unchanged branch and record the test count.

## 2. Wrapper

- [ ] 2.1 Restructure `scripts/bookorbit-version-cron.sh` into functions (`log`, `remote_exec`, `sync_checkout`, `detector_command`, `run_detector`, `create_audit_task`, `main`), running `main` only when executed directly; move the hermes lookup into `main`. Verify `bash -n` and that sourcing has no side effects.
- [ ] 2.2 Add `sync_checkout`: fetch with explicit refspec, `checkout --force --detach origin/main`, `reset --hard origin/main`, `rev-parse HEAD origin/main` equality; log and return non-zero on any failure. Verify with AC1/AC2 tests.
- [ ] 2.3 Remove `--commit` from the detector invocation. Verify with AC3 test.
- [ ] 2.4 Default `SSH_ALIAS=pc` and `WIN_REPO_PATH` to the cron-only worktree, overridable by `BOOKORBIT_SSH_ALIAS` / `BOOKORBIT_WIN_REPO_PATH`. Verify with AC5 test.

## 3. Tests

- [ ] 3.1 Add `test/version-watch-cron.test.ts` with the bare-origin + stale-clone fixture covering AC1-AC5; confirm the AC1 and AC3 tests fail against the old wrapper.

## 4. Docs

- [ ] 4.1 Update `docs/bookorbit-version-watch-runbook.md` (sync step and why, no main-clone / commits-to-main wording, cron-only worktree, env overrides) and the detector's header comment.

## 5. Verification

- [ ] 5.1 Dry run the detector (without `--commit`) in a scratch fixture synced from `origin/main`; record the JSON line.
- [ ] 5.2 Run `npm ci` and the five CI checks; record results.
