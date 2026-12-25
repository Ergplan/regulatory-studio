#!/bin/zsh
# Checks that the Mac mini can run Regulatory Studio unattended, and with --fix sets what it safely can.
#   ops/server_check.sh          report only
#   ops/server_check.sh --fix    also: restart after a power cut, never sleep, wake for network, restart if frozen
# It asks for your Mac password (sudo) only with --fix. Automatic login is a setting you change yourself (see below).
set -u
cd "$(dirname "$0")/.."
FIX=0; [ "${1:-}" = "--fix" ] && FIX=1
ok()   { echo "  ✓ $*"; }
bad()  { echo "  ✗ $*"; ISSUES=$((ISSUES+1)); }
note() { echo "    $*"; }
ISSUES=0

if [ $FIX = 1 ]; then
  echo "Setting power options (asks for your Mac password)..."
  sudo pmset -a autorestart 1 sleep 0 disksleep 0 womp 1 powernap 0 && sudo pmset -a displaysleep 15
  sudo systemsetup -setrestartfreeze on >/dev/null 2>&1
  echo
fi

echo "Power"
[ "$(pmset -g | awk '/ autorestart/{print $2}')" = "1" ] && ok "starts again by itself after a power cut" || bad "does not start again after a power cut (run with --fix)"
[ "$(pmset -g | awk '/^ sleep/{print $2}')" = "0" ] && ok "never goes to sleep" || bad "goes to sleep, so the 6 am scans can be missed (run with --fix)"
[ "$(pmset -g | awk '/ womp/{print $2}')" = "1" ] && ok "wakes for network access" || bad "does not wake for network access (run with --fix)"
systemsetup -getrestartfreeze 2>/dev/null | grep -q On && ok "restarts if the system freezes" || note "restart-if-frozen: could not read (needs --fix, or is already on)"

echo "Login (the jobs run only while this user is logged in)"
AUTO=$(defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser 2>/dev/null)
if [ "$AUTO" = "$USER" ]; then ok "logs in automatically as $USER"
else
  bad "does not log in automatically, so after a restart nothing runs until someone logs in"
  if fdesetup status 2>/dev/null | grep -q "On"; then
    note "FileVault is on, which blocks automatic login. Choose: keep FileVault and log in by hand after each restart,"
    note "or turn it off in System Settings > Privacy & Security > FileVault, then set automatic login."
  fi
  note "Set it in System Settings > Users & Groups > Automatically log in as: $USER"
fi

echo "Background jobs"
for j in scan review sync deploy; do
  launchctl print "gui/$(id -u)/in.joulewise.regstudio.$j" >/dev/null 2>&1 && ok "$j job loaded" || bad "$j job not loaded (run ops/install_mac.sh)"
done
curl -s -m 5 -o /dev/null http://127.0.0.1:8765/ && ok "review screen answering" || bad "review screen not answering"

echo "Accounts"
command -v gh >/dev/null && gh auth status >/dev/null 2>&1 && ok "GitHub sign-in works (publishing)" || bad "GitHub sign-in missing: run  gh auth login"
CL=$(command -v claude || ls ~/.local/bin/claude 2>/dev/null)
[ -n "$CL" ] && ok "Claude Code installed ($CL)" || bad "Claude Code not found"
LAST=$(ls -t data/store/logs/scan-*.log 2>/dev/null | head -1)
if [ -n "$LAST" ] && grep -qiE "Failed to authenticate|not logged|/login" "$LAST"; then bad "Claude was signed out during the last scan: run  claude  once and sign in"
else ok "no Claude sign-in problems in the last scan"; fi

echo "Disk and backups"
FREE=$(df -g . | awk 'NR==2{print $4}'); [ "${FREE:-0}" -ge 20 ] && ok "${FREE} GB free" || bad "only ${FREE} GB free"
N=$(ls data/store/backups/working-*.db 2>/dev/null | wc -l | tr -d ' '); [ "$N" -ge 1 ] && ok "$N database backups kept" || bad "no database backups yet"

echo
[ $ISSUES = 0 ] && echo "All good: the Mac can run unattended." || echo "$ISSUES thing(s) to fix, listed above with ✗."
