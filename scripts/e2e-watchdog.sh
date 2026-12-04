#!/bin/bash
# Real end-to-end check of the stall watchdog (macOS only, not part of `npm test`).
#   bash scripts/e2e-watchdog.sh [label] [port]
# Installs the app into temp dirs with a TEST label and a free port (--claude-home = an empty temp Claude directory),
# starts the job with `launchctl kickstart` and waits for GET / to answer 200. Then it creates a FIFO sessions/stall.json:
# the poll's readFile blocks on it for ever, like the hung filesystem calls that were seen after a sleep. Within 60 s the
# watchdog must log its line and ask launchd to restart the server: the pid changes and / answers 200 with the new pid.
# The new server stalls on the FIFO again (expected); the script removes the FIFO before its final checks.
# Cleans up on every exit path (FIFO, bootout, temp plist, app and dirs).
# Hard limits: the label must start with local.ai-monitor.test- (the real label is refused), port 4317 is refused,
# nothing under ~/.claude is touched, no window opens (the app is never started, only its server job). Run under `nvm use 22`.
set -u
REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO" || exit 2
LABEL="${1:-local.ai-monitor.test-$RANDOM$RANDOM}"
[[ "$LABEL" != local.ai-monitor.server ]] || { echo "e2e-watchdog: refusing the real label" >&2; exit 2; }
[[ "$LABEL" =~ ^local\.ai-monitor\.test-[A-Za-z0-9.-]+$ ]] || { echo "e2e-watchdog: the label must match local.ai-monitor.test-[A-Za-z0-9.-]+ (never the real one): $LABEL" >&2; exit 2; }
PORT="${2:-$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')}"
[[ "$PORT" =~ ^[0-9]+$ && "$PORT" != 4317 ]] || { echo "e2e-watchdog: bad port (4317 belongs to the real server): $PORT" >&2; exit 2; }
[[ "$(node --version)" == v22.* ]] || { echo "e2e-watchdog: run under Node 22 (nvm use 22)" >&2; exit 2; }

T="$(mktemp -d /tmp/ai-monitor-e2e-wd.XXXXXX)"
DEST="$T/apps"; LA="$T/LaunchAgents"; STATE="$T/state"; CH="$T/claude-home"
mkdir -p "$DEST" "$LA" "$STATE" "$CH/sessions" "$CH/jobs" "$CH/projects"
FIFO="$CH/sessions/stall.json"
TARGET="gui/$UID/$LABEL"
LOG="$STATE/server.log"
FAILED=0
ts() { date '+%H:%M:%S'; }
page() { curl -s -o /dev/null -w '%{http_code}' --max-time 2 "http://127.0.0.1:$PORT/"; }
loaded() { launchctl print "$TARGET" >/dev/null 2>&1 && echo yes || echo no; }
pid_of() { launchctl print "$TARGET" 2>/dev/null | sed -n 's/^	pid = //p'; }
check() { if [[ "$2" == "$3" ]]; then echo "ok:   $1"; else echo "FAIL: $1 (got '$2', wanted '$3')"; FAILED=1; fi; }
cleanup() {
  echo "--- cleanup $(ts)"
  rm -f "$FIFO"
  launchctl bootout "$TARGET" >/dev/null 2>&1
  # bootout returns while the server is still shutting down (SIGTERM, up to 3 s): wait until the job is really gone
  for _ in $(seq 1 100); do [[ "$(loaded)" == no ]] && break; sleep 0.2; done
  echo "job loaded after cleanup: $(loaded)"
  rm -rf "$T"; [[ -e "$T" ]] && echo "temp dir remains: $T" || echo "temp dir removed (plist, app, FIFO, log)"
  echo "port $PORT after cleanup: $(page)"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

echo "label=$LABEL port=$PORT tmp=$T"
echo "--- build $(ts)"
[[ -f dist/server/main.js && -f dist/web/index.html ]] || npm run build >/dev/null 2>&1
ls dist/server/main.js dist/web/index.html || exit 1
echo "--- install $(ts)"
AI_MONITOR_STATE_DIR="$STATE" node scripts/install-app.mjs --dest="$DEST" --launch-agents-dir="$LA" --label="$LABEL" --port="$PORT" --claude-home="$CH" || exit 1
echo "after install: loaded=$(loaded)"
check "plist passes the label to the server" "$(plutil -extract EnvironmentVariables.AI_MONITOR_LAUNCHD_LABEL raw -o - "$LA/$LABEL.plist")" "$LABEL"

echo "--- start the job $(ts)"
launchctl kickstart "$TARGET" || { echo "FAIL: kickstart"; exit 1; }
for _ in $(seq 1 60); do [[ "$(page)" == 200 ]] && break; sleep 0.5; done
check "/ answers 200" "$(page)" 200
PID1="$(pid_of)"
echo "pid before the stall: ${PID1:-none}"
[[ -n "$PID1" ]] || { echo "FAIL: no pid"; exit 1; }
# wait for the first poll so that a stall is a stall, not a slow start
for _ in $(seq 1 40); do [[ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 1 "http://127.0.0.1:$PORT/api/snapshot")" == 200 ]] && break; sleep 0.25; done

echo "--- create the FIFO $FIFO $(ts)"
mkfifo "$FIFO" || { echo "FAIL: mkfifo"; exit 1; }
START=$SECONDS; PID2=""
while (( SECONDS - START < 60 )); do
  P="$(pid_of)"
  if [[ -n "$P" && "$P" != "$PID1" && "$(page)" == 200 ]]; then PID2="$P"; break; fi
  sleep 1
done
echo "$(ts) +$((SECONDS - START)) s: pid now ${PID2:-unchanged}"
check "pid changed within 60 s" "$([[ -n "$PID2" ]] && echo changed || echo unchanged)" changed
check "/ answers 200 with the new pid ($PID1 -> ${PID2:-none})" "$([[ -n "$PID2" && "$(pid_of)" == "$PID2" ]] && page)" 200
# the next stall of the new server is expected: take the FIFO away before the final checks
rm -f "$FIFO"
sleep 3
if grep -q ' ai-monitor: watchdog: ingen pollning har blivit klar' "$LOG"; then echo "ok:   the log has the watchdog line"; else echo "FAIL: the log has no watchdog line"; FAILED=1; fi
echo "--- server log"; cat "$LOG"
[[ "$FAILED" == 0 ]] && echo "RESULT: PASS" || echo "RESULT: FAIL"
exit "$FAILED"
