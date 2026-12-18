# Design

## Context

See proposal.md. Facts this design relies on:

- The cron wrapper runs on the Mac mini and reaches the Windows PC with `ssh <alias> <command>`. The existing detector invocation (`powershell -NoProfile -Command cd '<path>'; node ...`) works today, so the remote default shell accepts a plain command line (it behaves like `cmd`: the `;` is passed through to PowerShell rather than split by the outer shell). The wrapper now sends `powershell -NoProfile -Command "Set-Location -LiteralPath '<path>' -ErrorAction Stop; node ..."`: one double-quoted `-Command` that no outer shell splits, a literal path, and a failed `Set-Location` exits non-zero before `node` runs.
- `ssh` exits with the remote command's exit status, so a failing `git` on the PC fails the local `ssh` call.
- The dedicated worktree is used only by the cron. Nobody edits files there.
- `scripts/check-bookorbit-version.mts` reads `.bookorbit-version-watch.json` next to itself (`REPO_ROOT` = the script's parent directory), so "the checkout the detector runs in" decides the baseline.

## Goals / Non-Goals

**Goals:** every run's baseline is `origin/main`'s state file; routine runs leave the worktree identical to `origin/main`; a sync failure is loud; the repo copy of the wrapper is deployable unchanged.

**Non-Goals:** changing how `trackedVersion` is advanced (still the audit task's PR); changing the detection signal; running `npm ci` on every run (see decision 4); removing the detector's `--commit` flag (kept for manual use; the wrapper no longer passes it).

## Decisions

**1. Sync the checkout in the wrapper, before the detector (the brief's preferred design).**
The wrapper runs, each as its own `ssh` call (every `git -C "<path>"` below also carries `--git-dir=.git --work-tree=.`, so a path without its own `.git` fails instead of git walking up to an enclosing repository; `.git` may be a gitfile in a linked worktree): `git -C "<path>" fetch origin +refs/heads/main:refs/remotes/origin/main`, `git -C "<path>" checkout --force --detach refs/remotes/origin/main`, `git -C "<path>" reset --hard refs/remotes/origin/main`, and `git -C "<path>" rev-parse HEAD refs/remotes/origin/main` (the two hashes must match; the fully qualified ref cannot be shadowed by a local branch or tag named `origin/main`). This makes both the detector _code_ and the state _file_ current, which matters because detector fixes land on main too.
_Alternative considered:_ have the detector read the baseline with `git show origin/main:.bookorbit-version-watch.json` after a fetch. Rejected: the detector code itself would still be the stale branch's, and the stale worktree would still need a fetch, so it fixes only half the problem and splits the logic between two places.
_Alternative considered:_ one PowerShell command chaining the git steps. Rejected: Windows PowerShell 5.1 has no `&&`, so failure propagation needs `$LASTEXITCODE` checks after each step, and the quoting nests inside the ssh string. Separate `ssh` calls running plain `git -C "<path>" ...` are valid in cmd, PowerShell and bash alike, and each exit status is checked by the wrapper directly.
_Details:_ the explicit refspec updates `refs/remotes/origin/main` even if the worktree's `remote.origin.fetch` were customised. `--force` on checkout discards the previous run's on-disk state-file edit (and anything else modified) so the checkout cannot be refused. `--detach` leaves the old `bookorbit-version-watch` branch ref (and its local-only commits) intact for inspection; nothing is deleted. Untracked files are not cleaned (`node_modules` is ignored and needed). Before any `ssh` call, `validate_target` limits the path to `^[A-Za-z0-9 _./:-]+$` (forward slashes; nothing cmd, PowerShell or bash would expand) and the alias to `^[A-Za-z0-9][A-Za-z0-9._@-]*$` (no leading `-`, so it cannot become an ssh option).

**2. Drop `--commit` from the wrapper.**
Routine check-ins were the source of the divergence. Without them, `lastCheckedAt`/`lastCheckedVersion` live only on disk until the next run's reset discards them; the run log already records each check with a timestamp, so nothing is lost. The detector's `--commit` flag and `commitStateFile` stay for manual use and keep their tests.

**3. Testability: sourceable wrapper with a transport seam.**
The wrapper defines `remote_exec <command-string>` (default `ssh "$SSH_ALIAS" "$1"`), `sync_checkout`, `detector_command`, `run_detector` and `main`, and calls `main` only when executed directly (`BASH_SOURCE[0] == $0`). The hermes lookup moves into `main`. Tests source the script, redefine `remote_exec` to run the same command string through local `bash -c`, and call `sync_checkout` against a temp bare repo + stale clone. The command strings tested are the ones sent over ssh.

**4. No `npm ci` in the sync step.**
The detector only needs `tsx`, which is already installed in the worktree. A weekly `npm ci` adds minutes and network dependence for no benefit. If a future main changes the detector's dependencies, the run fails loudly (non-zero exit, logged) and the fix is a one-off `npm ci` in the worktree; recorded as an open item.

**5. Defaults match the deployed copy; env overrides.**
`SSH_ALIAS="${BOOKORBIT_SSH_ALIAS:-pc}"`, `WIN_REPO_PATH="${BOOKORBIT_WIN_REPO_PATH:-C:/Users/Mason Fox/orca/workspaces/bookorbit-mcp/bookorbit-version-watch}"`.

## Risks / Trade-offs

- A run against a worktree someone is actively editing would discard their edits. Mitigation: the worktree is documented as cron-only; the runbook says so.
- If `origin/main` is unreachable the run fails rather than falling back to the last-known baseline. That is intended: a silent stale baseline is the bug being fixed.
