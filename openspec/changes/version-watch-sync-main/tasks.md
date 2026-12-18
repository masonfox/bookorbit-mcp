# Tasks

## 1. Baseline

- [x] 1.1 Run `npm ci`, then the five CI checks on the unchanged branch and record the test count.
  - Result: format:check (after formatting this change's own artifacts), lint, typecheck and build passed; tests 627. `test/cache.test.ts` "published snapshots stay complete…" fails intermittently on Windows with `EPERM` on rename (pre-existing, unrelated; 1 of 2 baseline runs).

## 2. Wrapper

- [x] 2.1 Restructure `scripts/bookorbit-version-cron.sh` into functions (`log`, `remote_exec`, `remote_git`, `sync_checkout`, `detector_command`, `json_field`, `main`), running `main` only when executed directly; move the hermes lookup into `main`. Verified with `bash -n` and the "sourcing the wrapper runs nothing" test.
- [x] 2.2 Add `sync_checkout`: fetch with explicit refspec, `checkout --force --detach origin/main`, `reset --hard origin/main`, `rev-parse HEAD origin/main` equality; log and return non-zero on any failure. Verified by the AC1/AC2 tests.
- [x] 2.3 Remove `--commit` from the detector invocation. Verified by the AC3 test.
- [x] 2.4 Default `SSH_ALIAS=pc` and `WIN_REPO_PATH` to the cron-only worktree, overridable by `BOOKORBIT_SSH_ALIAS` / `BOOKORBIT_WIN_REPO_PATH`. Verified by the AC5 test.

## 3. Tests

- [x] 3.1 Add `test/version-watch-cron.test.ts` with the bare-origin + stale-clone fixture covering AC1-AC5 (8 tests). All 8 fail against the old wrapper (`7c932cd:scripts/bookorbit-version-cron.sh`) and pass against the new one. The git-env sanitizer moved to `test/git-env.ts` so both version-watch test files share it; `check-bookorbit-version.mts` exports `runCheck` (same behaviour) so the no-commit run is testable offline.

## 4. Docs

- [x] 4.1 Update `docs/bookorbit-version-watch-runbook.md` (new section 0 on the sync and why, pipeline, baseline example at v3.12.0, ops handoff for `pc` and the cron-only worktree, env overrides) and the detector's header comment.

## 5. Verification

- [x] 5.1 Dry run: scratch clone at the stale `2798f9b` (`trackedVersion v3.10.0`), synced by the wrapper's `sync_checkout` against the real GitHub origin to `7c932cd`, then the real detector against the GitHub API: `{"gapAuditNeeded":true,"trackedVersion":"v3.12.0","latestVersion":"v3.13.0",...}`, commit count unchanged (174), only an on-disk state-file edit.
- [x] 5.2 `npm ci` and the five CI checks: format:check, lint, typecheck, build pass; `npm test` 635/635 pass (two consecutive runs; one earlier run hit the pre-existing `cache.test.ts` EPERM flake).

## 6. Review fixes

- [x] 6.1 Apply the multi-review findings, one commit each with its regression test: F (runbook names both `sync step failed` and `sync check failed`), B (`refs/remotes/origin/main` in checkout/reset/rev-parse), A (HEAD check needs two 40-hex lines that match), E (`--git-dir=.git --work-tree=.` so git never acts on an enclosing repo), D (`validate_target` allowlists the path and alias before any `ssh` call), C (`Set-Location -LiteralPath ... -ErrorAction Stop` in one double-quoted `-Command`), G (the main-flow test checks the exact detector command sent). `test/version-watch-cron.test.ts` now has 18 tests (was 8).
- [x] 6.2 Round-2 review fixes: security-1 (`validate_target` no longer echoes the rejected path or alias, so a newline cannot forge log lines), tests-1 (fixtures use the first of the temp dir or `node_modules/.cache/version-watch-cron-test` whose resolved path passes the allowlist, and skip with a reason if neither does).
