#!/usr/bin/env bash
# Weekly BookOrbit version-watch cron wrapper.
#
# Intended host: the Mac mini (masonfox) — NOT the Windows PC. This script needs the local
# `hermes` CLI and the shared kanban.db (~/.hermes/kanban.db), both of which live on the Mac
# mini; it reaches the bookorbit-mcp repo on the Windows PC over the existing `win` SSH alias
# (see ~/.hermes/skills/.../windows-remote-dev, or the dev bot's copy of that skill).
#
# What it does, each run:
#   1. SSH to the Windows PC and run scripts/check-bookorbit-version.mts inside the
#      bookorbit-mcp repo's MAIN clone (not a worktree — this is routine automation, not a
#      dev change, so it commits straight to main; see runbook for why).
#   2. Parse the single JSON line that script prints to stdout.
#   3. If gapAuditNeeded=true, create ONE kanban task (assignee: dev) describing the audit,
#      using an idempotency key derived from the version so a retried/duplicate cron run
#      never opens two tasks for the same release.
#   4. Log everything (one line per step, ISO timestamps) to $LOG_FILE so ops can wire
#      failure alerting off this file (or off this script's own exit code — non-zero on any
#      failure in steps 1-3).
#
# This script does NOT run the API gap audit itself and does NOT decide whether gaps exist.
# That is deliberately left to the dev-profile worker on the created kanban task, which has
# the coding-agent judgment to diff BookOrbit's source against the MCP's tool coverage (the
# same methodology as docs/coverage-review-2026-11.md). A cron script should only ever decide
# "is there a new version", never "does this new version actually break anything".
set -euo pipefail

LOG_FILE="${BOOKORBIT_VERSION_WATCH_LOG:-$HOME/Library/Logs/bookorbit-version-watch.log}"
WIN_REPO_PATH="C:/Users/Mason Fox/git/bookorbit-mcp"
SSH_ALIAS="win"
# cron/launchd run with a minimal PATH that usually doesn't include the hermes CLI — resolve
# it explicitly rather than relying on `hermes` being found, per the hermes-agent skill.
HERMES_BIN="${HERMES_BIN:-$HOME/.hermes/hermes-agent/.hermes/bin/hermes}"
if ! command -v "$HERMES_BIN" >/dev/null 2>&1; then
  HERMES_BIN="$(command -v hermes || true)"
fi
if [ -z "$HERMES_BIN" ]; then
  echo "ERROR: hermes CLI not found (checked \$HERMES_BIN and PATH)" >&2
  exit 1
fi

log() {
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" | tee -a "$LOG_FILE"
}

mkdir -p "$(dirname "$LOG_FILE")"
log "bookorbit-version-watch: starting weekly check"

CHECK_OUTPUT="$(ssh "$SSH_ALIAS" "powershell -NoProfile -Command cd '$WIN_REPO_PATH'; node --import tsx scripts/check-bookorbit-version.mts --commit" 2> >(tee -a "$LOG_FILE" >&2))" \
  || { log "ERROR: check-bookorbit-version.mts failed over SSH (see above)"; exit 1; }

# The SSH session may prepend OpenSSH's pq-key-exchange warning banner (see
# windows-remote-dev skill) — take only the last line, which is always the script's JSON.
JSON_LINE="$(printf '%s\n' "$CHECK_OUTPUT" | tail -n 1)"
log "check result: $JSON_LINE"

GAP_AUDIT_NEEDED="$(printf '%s' "$JSON_LINE" | node -e 'let d="";process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>console.log(JSON.parse(d).gapAuditNeeded))')"

if [ "$GAP_AUDIT_NEEDED" != "true" ]; then
  log "no new BookOrbit release ahead of the tracked version — nothing to do"
  exit 0
fi

LATEST_VERSION="$(printf '%s' "$JSON_LINE" | node -e 'let d="";process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>console.log(JSON.parse(d).latestVersion))')"
TRACKED_VERSION="$(printf '%s' "$JSON_LINE" | node -e 'let d="";process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>console.log(JSON.parse(d).trackedVersion))')"
RELEASE_URL="$(printf '%s' "$JSON_LINE" | node -e 'let d="";process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>console.log(JSON.parse(d).releaseUrl))')"

log "new BookOrbit release detected: $LATEST_VERSION (tracked: $TRACKED_VERSION) — creating audit task"

TASK_BODY=$(cat <<EOF
BookOrbit released ${LATEST_VERSION} (tracked baseline: ${TRACKED_VERSION}). Release: ${RELEASE_URL}

Run the same audit methodology as docs/coverage-review-2026-11.md in the bookorbit-mcp repo
(~/git/bookorbit-mcp on the Windows PC, GitHub masonfox/bookorbit-mcp):

1. Diff BookOrbit's source (github.com/bookorbit/bookorbit) between the tag in
   .bookorbit-version-watch.json's "trackedVersion" and ${LATEST_VERSION} — controllers,
   DTOs, and shared types the MCP client touches (see src/bookorbit-client.ts,
   src/*-tools.ts for what's in scope).
2. Produce/append a dated docs/coverage-review-YYYY-MM.md with Breakages (B#) and Gaps (G#)
   tables (ID, description, affected tools, proposed fix, effort) in the same format as the
   existing review.
3. Re-run scripts/generate-route-catalog.mts against a checkout of the new BookOrbit tag to
   refresh src/admin-routes.json if any admin route shape changed.
4. Update .bookorbit-version-watch.json: set trackedVersion to ${LATEST_VERSION} and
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

printf '%s' "$TASK_BODY" | "$HERMES_BIN" kanban create \
  "Audit bookorbit-mcp vs BookOrbit ${LATEST_VERSION} API" \
  --assignee dev \
  --body-file - \
  --idempotency-key "bookorbit-audit-${LATEST_VERSION}" \
  --json \
  >> "$LOG_FILE" 2>&1 \
  || { log "ERROR: hermes kanban create failed"; exit 1; }

log "audit task created (or already existed) for ${LATEST_VERSION}"
