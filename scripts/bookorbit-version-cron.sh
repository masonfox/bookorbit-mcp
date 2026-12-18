#!/usr/bin/env bash
# Weekly BookOrbit version-watch cron wrapper.
#
# Intended host: the Mac mini (masonfox) — NOT the Windows PC. This script needs the local
# `hermes` CLI and the shared kanban.db (~/.hermes/kanban.db), both of which live on the Mac
# mini; it reaches a cron-only bookorbit-mcp worktree on the Windows PC over SSH (alias
# BOOKORBIT_SSH_ALIAS, default `pc`; see the windows-remote-dev skill).
#
# What it does, each run:
#   1. Sync: over SSH, bring the cron-only worktree (BOOKORBIT_WIN_REPO_PATH) to exactly
#      origin/main — fetch main, detached checkout, hard reset, then check HEAD == origin/main.
#      The tracked baseline (.bookorbit-version-watch.json) and the detector script are
#      therefore always main's, never a stale local branch's. Any failure here fails the run.
#   2. SSH again and run scripts/check-bookorbit-version.mts in that worktree WITHOUT
#      --commit: routine runs never commit, so the worktree never diverges from origin/main.
#      lastCheckedAt/lastCheckedVersion stay on disk only (the next sync discards them).
#   3. Parse the single JSON line that script prints to stdout.
#   4. If gapAuditNeeded=true, create ONE kanban task (assignee: dev) describing the audit,
#      using an idempotency key derived from the version so a retried/duplicate cron run
#      never opens two tasks for the same release.
#   5. Log everything (one line per step, ISO timestamps) to $LOG_FILE so ops can wire
#      failure alerting off this file (or off this script's own exit code — non-zero on any
#      failure in steps 1-4).
#
# This script does NOT run the API gap audit itself and does NOT decide whether gaps exist.
# That is deliberately left to the dev-profile worker on the created kanban task, which has
# the coding-agent judgment to diff BookOrbit's source against the MCP's tool coverage (the
# same methodology as docs/coverage-review-2026-11.md). A cron script should only ever decide
# "is there a new version", never "does this new version actually break anything".
#
# The script only runs when executed; sourcing it (as test/version-watch-cron.test.ts does)
# defines the functions below and nothing else.
set -euo pipefail

LOG_FILE="${BOOKORBIT_VERSION_WATCH_LOG:-$HOME/Library/Logs/bookorbit-version-watch.log}"
# Defaults are the Mac mini deployment's values, so the repo copy deploys unchanged.
WIN_REPO_PATH="${BOOKORBIT_WIN_REPO_PATH:-C:/Users/Mason Fox/orca/workspaces/bookorbit-mcp/bookorbit-version-watch}"
SSH_ALIAS="${BOOKORBIT_SSH_ALIAS:-pc}"

log() {
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" | tee -a "$LOG_FILE"
}

# Checks the target settings before anything is sent. The path is interpolated into command
# lines run by the remote shell (cmd, PowerShell or bash) and into a PowerShell
# single-quoted string, so it is limited to characters none of them expand: letters, digits,
# space, _ . / : - (forward slashes only). The alias must not start with '-', so ssh cannot
# read it as an option. Returns non-zero with an ERROR on stderr (and in the log, if its
# directory exists) when either is invalid.
validate_target() {
  local path_re='^[A-Za-z0-9 _./:-]+$' alias_re='^[A-Za-z0-9][A-Za-z0-9._@-]*$' err=""
  if ! [[ "$WIN_REPO_PATH" =~ $path_re ]]; then
    err="BOOKORBIT_WIN_REPO_PATH may contain only letters, digits, spaces and _ . / : - (forward slashes); the rejected value is not shown"
  elif ! [[ "$SSH_ALIAS" =~ $alias_re ]]; then
    err="BOOKORBIT_SSH_ALIAS must start with a letter or digit and contain only letters, digits and . _ @ -; the rejected value is not shown"
  fi
  if [ -z "$err" ]; then
    return 0
  fi
  echo "ERROR: $err" >&2
  if [ -d "$(dirname "$LOG_FILE")" ]; then
    printf '%s ERROR: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$err" >>"$LOG_FILE"
  fi
  return 1
}

# Runs one command line on the Windows PC. ssh exits with the remote command's status.
# Tests redefine this to run the same command line locally.
remote_exec() {
  ssh "$SSH_ALIAS" "$1"
}

# A `git -C "<worktree>" --git-dir=.git --work-tree=. <args>` command line. Plain
# double-quoted git invocations parse the same in cmd, PowerShell and bash, so this does not
# depend on the remote default shell. The explicit git dir stops git from walking up to an
# enclosing repository when the worktree has no .git of its own (that fails instead); .git
# may be a gitfile, as in a linked worktree.
remote_git() {
  printf 'git -C "%s" --git-dir=.git --work-tree=. %s' "$WIN_REPO_PATH" "$*"
}

# Brings the cron-only worktree to exactly origin/main. That worktree is never edited by
# hand, so discarding its local changes (the previous run's on-disk state file) is intended;
# --detach leaves any old local branch ref untouched. The fully qualified
# refs/remotes/origin/main (written by the fetch) cannot be shadowed by a local branch or tag
# named origin/main. Returns non-zero, after logging the failed step, on any failure.
sync_checkout() {
  local step out lines head_sha main_sha
  validate_target || return 1
  for step in \
    "fetch origin +refs/heads/main:refs/remotes/origin/main" \
    "checkout --force --detach refs/remotes/origin/main" \
    "reset --hard refs/remotes/origin/main"; do
    if ! remote_exec "$(remote_git "$step")" >>"$LOG_FILE" 2>&1; then
      log "ERROR: sync step failed: git $step (in $WIN_REPO_PATH)"
      return 1
    fi
  done
  if ! out="$(remote_exec "$(remote_git rev-parse HEAD refs/remotes/origin/main)" 2>>"$LOG_FILE")"; then
    log "ERROR: sync step failed: git rev-parse HEAD refs/remotes/origin/main (in $WIN_REPO_PATH)"
    return 1
  fi
  # git prints one hash per ref, so require at least two lines and compare the last two (an
  # SSH banner may precede git's output). A single line is never accepted as both hashes.
  out="$(printf '%s\n' "$out" | tr -d '\r')"
  lines="$(printf '%s\n' "$out" | wc -l | tr -d ' ')"
  head_sha="$(printf '%s\n' "$out" | tail -n 2 | head -n 1)"
  main_sha="$(printf '%s\n' "$out" | tail -n 1)"
  if [ "$lines" -lt 2 ] \
    || ! [[ "$head_sha" =~ ^[0-9a-f]{40}$ ]] \
    || ! [[ "$main_sha" =~ ^[0-9a-f]{40}$ ]] \
    || [ "$head_sha" != "$main_sha" ]; then
    log "ERROR: sync check failed: HEAD ($head_sha) is not origin/main ($main_sha) in $WIN_REPO_PATH"
    return 1
  fi
  log "synced $WIN_REPO_PATH to origin/main ($main_sha)"
}

# The detector command line. Deliberately no --commit: routine runs must not commit. The
# whole -Command is one double-quoted argument so cmd cannot split it; -LiteralPath treats
# the path literally (no wildcards); -ErrorAction Stop makes a failed Set-Location end the
# command with a non-zero exit before node runs.
detector_command() {
  printf 'powershell -NoProfile -Command "Set-Location -LiteralPath '\''%s'\'' -ErrorAction Stop; node --import tsx scripts/check-bookorbit-version.mts"' "$WIN_REPO_PATH"
}

json_field() {
  printf '%s' "$1" | node -e 'let d="";process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>console.log(JSON.parse(d)[process.argv[1]]))' "$2"
}

main() {
  validate_target || return 1

  # cron/launchd run with a minimal PATH that usually doesn't include the hermes CLI — resolve
  # it explicitly rather than relying on `hermes` being found, per the hermes-agent skill.
  HERMES_BIN="${HERMES_BIN:-$HOME/.hermes/hermes-agent/.hermes/bin/hermes}"
  if ! command -v "$HERMES_BIN" >/dev/null 2>&1; then
    HERMES_BIN="$(command -v hermes || true)"
  fi
  if [ -z "$HERMES_BIN" ]; then
    echo "ERROR: hermes CLI not found (checked \$HERMES_BIN and PATH)" >&2
    return 1
  fi
  mkdir -p "$(dirname "$LOG_FILE")"
  log "bookorbit-version-watch: starting weekly check ($SSH_ALIAS:$WIN_REPO_PATH)"

  sync_checkout || { log "ERROR: could not sync the worktree to origin/main; detector not run"; return 1; }

  local check_output json_line gap_audit_needed latest_version tracked_version release_url task_body
  check_output="$(remote_exec "$(detector_command)" 2> >(tee -a "$LOG_FILE" >&2))" \
    || { log "ERROR: check-bookorbit-version.mts failed over SSH (see above)"; return 1; }

  # The SSH session may prepend OpenSSH's pq-key-exchange warning banner (see
  # windows-remote-dev skill) — take only the last line, which is always the script's JSON.
  json_line="$(printf '%s\n' "$check_output" | tail -n 1)"
  log "check result: $json_line"

  gap_audit_needed="$(json_field "$json_line" gapAuditNeeded)"

  if [ "$gap_audit_needed" != "true" ]; then
    log "no new BookOrbit release ahead of the tracked version — nothing to do"
    return 0
  fi

  latest_version="$(json_field "$json_line" latestVersion)"
  tracked_version="$(json_field "$json_line" trackedVersion)"
  release_url="$(json_field "$json_line" releaseUrl)"

  log "new BookOrbit release detected: $latest_version (tracked: $tracked_version) — creating audit task"

  task_body=$(cat <<EOF
BookOrbit released ${latest_version} (tracked baseline: ${tracked_version}). Release: ${release_url}

Run the same audit methodology as docs/coverage-review-2026-11.md in the bookorbit-mcp repo
(~/git/bookorbit-mcp on the Windows PC, GitHub masonfox/bookorbit-mcp):

1. Diff BookOrbit's source (github.com/bookorbit/bookorbit) between the tag in
   .bookorbit-version-watch.json's "trackedVersion" and ${latest_version} — controllers,
   DTOs, and shared types the MCP client touches (see src/bookorbit-client.ts,
   src/*-tools.ts for what's in scope).
2. Produce/append a dated docs/coverage-review-YYYY-MM.md with Breakages (B#) and Gaps (G#)
   tables (ID, description, affected tools, proposed fix, effort) in the same format as the
   existing review.
3. Re-run scripts/generate-route-catalog.mts against a checkout of the new BookOrbit tag to
   refresh src/admin-routes.json if any admin route shape changed.
4. Update .bookorbit-version-watch.json: set trackedVersion to ${latest_version} and
   trackedAt to today, in the SAME commit as the coverage-review doc.
5. If the review finds any Breakages or must-do Gaps, open a follow-up kanban task
   (assignee: dev) to implement the fixes, same pattern as the existing audit→implement
   pipeline (see task t_a9ae06a2 → t_e4be1e04 for the shape of that split) — do not
   implement fixes on this same task/branch.
6. If the review finds nothing actionable, commit the updated coverage-review doc and
   .bookorbit-version-watch.json anyway (the "evaluated, nothing to do" state is still worth
   recording) and complete this task with that in the summary.

Do this in its own Orca worktree/branch (per the dev bot's sdlc skill), not on main.
EOF
)

  printf '%s' "$task_body" | "$HERMES_BIN" kanban create \
    "Audit bookorbit-mcp vs BookOrbit ${latest_version} API" \
    --assignee dev \
    --body-file - \
    --idempotency-key "bookorbit-audit-${latest_version}" \
    --json \
    >> "$LOG_FILE" 2>&1 \
    || { log "ERROR: hermes kanban create failed"; return 1; }

  log "audit task created (or already existed) for ${latest_version}"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
