#!/bin/zsh
# Bring the installed launchd jobs in line with ops/launchd/*.plist after a code update, without a terminal.
# Called by the scan (after it pulls new code) and by the deploy job every 10 minutes. A job whose installed
# copy already matches is left alone; a job that is running right now is skipped and picked up on a later call,
# so a scan or a deploy is never cut off halfway.
set -u
cd "$(dirname "$0")/.."
REPO=$(pwd)
AGENTS="$HOME/Library/LaunchAgents"
DOMAIN="gui/$(id -u)"
LOG="data/store/logs/jobs.log"
mkdir -p data/store/logs
for j in scan review sync deploy; do
  want=$(sed "s|REPO_PATH|$REPO|g" "ops/launchd/$j.plist")
  have="$AGENTS/in.joulewise.regstudio.$j.plist"
  [ -f "$have" ] || continue                                # never installed here: leave it to ops/install_mac.sh
  [ "$want" = "$(cat "$have")" ] && continue
  if launchctl print "$DOMAIN/in.joulewise.regstudio.$j" 2>/dev/null | grep -q "state = running"; then
    case $j in review|sync) ;; *) continue ;; esac          # long-running services are meant to be running
  fi
  old=$(cat "$have")
  print -r -- "$want" > "$have"
  launchctl bootout "$DOMAIN/in.joulewise.regstudio.$j" 2>/dev/null
  ok=0
  for attempt in 1 2 3 4 5; do
    launchctl bootstrap "$DOMAIN" "$have" 2>/dev/null && { ok=1; break; }
    sleep 2
  done
  echo "$(date '+%F %T') $j: $([ $ok = 1 ] && echo reloaded with the new schedule || echo 'reload failed, will retry')" >> "$LOG"
  if [ $ok = 0 ]; then                                      # put the old copy back so the next call tries again
    print -r -- "$old" > "$have"
    launchctl bootstrap "$DOMAIN" "$have" 2>/dev/null
  fi
done
exit 0
