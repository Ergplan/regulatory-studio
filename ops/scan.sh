#!/bin/zsh
# The scan: runs on the Mac mini on Tuesday and Friday mornings (ops/launchd/scan.plist).
# It fetches what the commissions and APTEL have posted, has Claude read it, runs the checks,
# and leaves everything as PROPOSED in the review queue. It then refreshes the preview site.
# Nothing reaches the public site from here: that needs a reviewer's approval.
# Each stage resumes from database state, so a run cut short by a usage limit is finished by the next.
set -u
setopt null_glob 2>/dev/null || true   # a pattern with no match (e.g. no ~/.nvm) must not stop the scan
cd "$(dirname "$0")/.."
# Only one run at a time: a scan and ops/start.sh must never work on the database together.
LOCK=data/store/run.lock
mkdir -p data/store
take_lock() {
  if mkdir "$LOCK" 2>/dev/null; then echo $$ > "$LOCK/pid"; return 0; fi
  local pid; pid=$(cat "$LOCK/pid" 2>/dev/null)
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then return 1; fi
  rm -rf "$LOCK"; mkdir "$LOCK" 2>/dev/null && { echo $$ > "$LOCK/pid"; return 0; }; return 1
}
if ! take_lock; then
  mkdir -p data/store/logs
  echo "=== $(date): another run (ops/start.sh or a scan) is in progress; this scan is skipped ===" >> "data/store/logs/scan-$(date +%Y-%m-%d).log"
  exit 0
fi
trap 'rm -rf "$LOCK"' EXIT
source .venv/bin/activate
[ -f ops/studio.env ] && { set -a; source ops/studio.env; set +a; }
# Background jobs start with a bare PATH; find the Claude Code command where it is usually installed.
command -v claude >/dev/null 2>&1 || for d in "$HOME/.local/bin" "$HOME/.claude/local" /opt/homebrew/bin /usr/local/bin "$HOME"/.nvm/versions/node/*/bin "$HOME/.npm-global/bin"; do
  [ -x "$d/claude" ] && { export PATH="$d:$PATH"; break; }
done
mkdir -p data/store/logs data/store/backups
LOG="data/store/logs/scan-$(date +%Y-%m-%d).log"
STATUS=ok
step() { echo "--- $*"; "$@" || { STATUS="problems: see $LOG"; echo "FAILED: $*"; }; }
{
  echo "=== scan started $(date) ==="
  # A copy of the database before anything is changed; the last 14 are kept
  sqlite3 data/store/working.db ".backup 'data/store/backups/working-$(date +%Y%m%d-%H%M).db'" 2>/dev/null \
    && ls -t data/store/backups/working-*.db | tail -n +15 | xargs rm -f
  step regstudio download --limit 80          # last 14 days, skipping what is already fetched
  regstudio check-inbox || echo "check-inbox: problems listed above; intake skips bad files"
  command -v claude >/dev/null 2>&1 || echo "WARNING: the claude command was not found; AI steps will fail (set REGSTUDIO_CLAUDE_BIN in ops/studio.env)"
  regstudio retry --all                       # documents whose AI step failed last time get another try
  step regstudio run intake extract registry amend
  step regstudio run consult --limit 20
  step regstudio run triage --limit 120
  step regstudio run read --limit 30
  step regstudio run headlines --limit 40
  step regstudio run check --limit 30         # number check and two AI reviewers, before legal review
  step regstudio run impact --limit 20
  step regstudio run figures --limit 30
  step regstudio run comments --limit 10
  step regstudio run revise --limit 20         # answer the legal team's comments with proposed revisions
  step regstudio run learn --limit 15          # propose a few cited sector facts from newly read documents
  step regstudio run commercial --limit 8      # beta commercial illustrations that were asked for
  step regstudio run check --limit 30          # re-check any summary changed by an accepted revision
  regstudio memory                             # refresh data/memory/house_notes.md
  [ "$(date +%u)" = "5" ] && step regstudio run draft   # Friday: assemble the week's digest
  step regstudio deploy --refresh               # preview site shows the new proposals; public site only what is approved
  [ -n "${REGSTUDIO_MAIL_REVIEW:-}" ] && [ -f data/store/gmail_token.json ] && step regstudio mail-review   # tell reviewers what waits
  regstudio status
  echo "=== scan finished $(date): $STATUS ==="
} >> "$LOG" 2>&1
printf '{"finished": "%s", "status": "%s"}\n' "$(date +%Y-%m-%dT%H:%M:%S%z)" "$STATUS" > data/store/scan_last.json
