#!/bin/bash
# Real end-to-end check against systemd (Linux only, not part of `npm test`).
#   bash scripts/e2e-linux.sh [label] [port]
# Installs the app with a TEST label and a free port: the unit goes into $XDG_RUNTIME_DIR/systemd/user (a runtime directory
# systemd searches, so nothing under ~/.config is touched), everything else into temp dirs; --claude-home is a copy of
# test/fixtures/claude-home. Then it
#   1. runs the launcher with AI_MONITOR_DRY_OPEN=1 (nothing opens): status 0, and GET / keeps answering 200 for 10 s,
#   2. makes the poll hang on a FIFO (sessions/stall.json): within 60 s the unit must get a new MainPID that answers on /,
#      and the log must show the watchdog's stall line and its systemd restart line, and no "misslyckades" after the stall,
#   3. cleans up in a trap: uninstall-app, daemon-reload, temp dirs; the unit must end up as LoadState=not-found.
# Hard limits: the label must start with local.ai-monitor.e2e- (the real label is refused), port 4317 is refused, nothing
# under ~/.claude, ~/.config, ~/.local is touched. Run with Node 22 first on PATH.
set -u
REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO" || exit 2
[[ "$(uname -s)" == Linux ]] || { echo "e2e-linux: Linux only" >&2; exit 2; }
[[ "$(node --version)" == v22.* ]] || { echo "e2e-linux: run with Node 22 first on PATH" >&2; exit 2; }
systemctl --user show -p Version >/dev/null 2>&1 || { echo "e2e-linux: systemctl --user does not answer" >&2; exit 2; }
[[ -n "${XDG_RUNTIME_DIR:-}" && -d "$XDG_RUNTIME_DIR/systemd" ]] || { echo "e2e-linux: XDG_RUNTIME_DIR/systemd is missing" >&2; exit 2; }
LABEL="${1:-local.ai-monitor.e2e-$$}"
[[ "$LABEL" =~ ^local\.ai-monitor\.e2e-[A-Za-z0-9.-]+$ ]] || { echo "e2e-linux: the label must match local.ai-monitor.e2e-[A-Za-z0-9.-]+ (never the real one): $LABEL" >&2; exit 2; }
PORT="${2:-$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')}"
[[ "$PORT" =~ ^[0-9]+$ && "$PORT" != 4317 ]] || { echo "e2e-linux: bad port (4317 belongs to the real server): $PORT" >&2; exit 2; }

UNIT="$LABEL.service"
UNIT_DIR="$XDG_RUNTIME_DIR/systemd/user"
T="$(mktemp -d /tmp/ai-monitor-e2e-linux.XXXXXX)"
DATA="$T/data"; APPS="$T/applications"; STATE="$T/state"; CH="$T/claude-home"
mkdir -p "$DATA" "$APPS" "$STATE"
cp -r test/fixtures/claude-home "$CH"
mkdir -p "$CH/sessions" "$CH/jobs" "$CH/projects"
FIFO="$CH/sessions/stall.json"
LOG="$STATE/server.log"
FAILED=0
FEED=""
ts() { date '+%H:%M:%S'; }
page() { curl -s -o /dev/null -w '%{http_code}' --max-time 2 "http://127.0.0.1:$PORT/"; }
prop() { systemctl --user show -p "$1" --value "$UNIT" 2>/dev/null; }
check() { if [[ "$2" == "$3" ]]; then echo "ok:   $1"; else echo "FAIL: $1 (got '$2', wanted '$3')"; FAILED=1; fi; }
cleanup() {
  echo "--- cleanup $(ts)"
  [[ -n "$FEED" ]] && { kill "$FEED" 2>/dev/null; wait "$FEED" 2>/dev/null; }
  rm -f "$FIFO"
  node scripts/uninstall-app.mjs --data-dir="$DATA" --unit-dir="$UNIT_DIR" --applications-dir="$APPS" --label="$LABEL" >/dev/null 2>&1
  rm -f "$UNIT_DIR/$UNIT"   # in case uninstall-app could not run
  systemctl --user daemon-reload
  echo "LoadState after cleanup: $(prop LoadState)"
  [[ -e "$UNIT_DIR/$UNIT" ]] && echo "unit file remains: $UNIT_DIR/$UNIT"
  rm -rf "$T"; [[ -e "$T" ]] && echo "temp dir remains: $T" || echo "temp dir removed"
  echo "port $PORT after cleanup: $(page)"
  if [[ "$(prop LoadState)" != not-found ]]; then echo "FAIL: the unit is still known to systemd"; FAILED=1; fi
}
final() { local rc=$?; cleanup; [[ "$FAILED" == 0 && "$rc" == 0 ]] && echo "RESULT: PASS" || { echo "RESULT: FAIL"; exit 1; }; exit 0; }
trap final EXIT
trap 'exit 130' INT TERM

echo "label=$LABEL port=$PORT tmp=$T"
echo "--- build $(ts)"
npm run build >/dev/null 2>&1  # always: a stale dist/ would hide changes to the server
ls dist/server/main.js dist/web/index.html >/dev/null || { echo "FAIL: no build"; exit 1; }

echo "--- install $(ts)"
AI_MONITOR_STATE_DIR="$STATE" node scripts/install-app.mjs --data-dir="$DATA" --unit-dir="$UNIT_DIR" --applications-dir="$APPS" \
  --label="$LABEL" --port="$PORT" --claude-home="$CH" || { echo "FAIL: install"; exit 1; }
check "the unit comes from the runtime directory" "$(prop FragmentPath)" "$UNIT_DIR/$UNIT"

echo "--- launcher $(ts)"
AI_MONITOR_DRY_OPEN=1 AI_MONITOR_STATE_DIR="$STATE" bash "$DATA/bin/ai-monitor-launch"
check "the launcher exits 0" "$?" 0
check "/ answers 200 right after the launcher" "$(page)" 200
PID1="$(prop MainPID)"
echo "MainPID: ${PID1:-none}"
[[ -n "$PID1" && "$PID1" != 0 ]] || { echo "FAIL: no MainPID"; exit 1; }
ALIVE=1
for _ in $(seq 1 20); do [[ "$(page)" == 200 ]] || ALIVE=0; sleep 0.5; done
check "/ answers 200 throughout the 10 s after the launcher exited" "$ALIVE" 1
check "the MainPID did not change meanwhile" "$(prop MainPID)" "$PID1"
# wait for the first poll so that a stall is a stall, not a slow start
for _ in $(seq 1 40); do [[ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 1 "http://127.0.0.1:$PORT/api/snapshot")" == 200 ]] && break; sleep 0.25; done

echo "--- create the FIFO $FIFO $(ts)"
mkfifo "$FIFO" || { echo "FAIL: mkfifo"; exit 1; }
START=$SECONDS; PID2=""
while (( SECONDS - START < 60 )); do
  P="$(prop MainPID)"
  if [[ -n "$P" && "$P" != 0 && "$P" != "$PID1" && "$(page)" == 200 ]]; then PID2="$P"; break; fi
  sleep 1
done
echo "$(ts) +$((SECONDS - START)) s: MainPID now ${PID2:-unchanged}"
check "MainPID changed within 60 s" "$([[ -n "$PID2" ]] && echo changed || echo unchanged)" changed
check "/ answers 200 with the new MainPID ($PID1 -> ${PID2:-none})" "$([[ -n "$PID2" && "$(prop MainPID)" == "$PID2" ]] && page)" 200
check "the log has the watchdog stall line" "$(grep -c 'watchdog: ingen pollning har blivit klar på över' "$LOG")" 1
# systemd's stop may SIGTERM the `systemctl --no-block restart` child (same cgroup) before it exits: either way the server
# logs a "systemd startar om" line (with or without the expected-interruption note), never a failure.
check "the log has the watchdog's systemd restart line" "$([[ "$(grep -cF "watchdog: systemd startar om $UNIT" "$LOG")" -ge 1 ]] && echo yes || echo no)" yes
check "the log has no 'misslyckades' after the stall" "$(sed -n '/watchdog: ingen pollning har blivit klar på över/,$p' "$LOG" | grep -c misslyckades)" 0
# The new server's first poll blocks on the FIFO too (and a server that never polled exits 1 instead of restarting again),
# so keep opening the FIFO for writing until the new server is ready, then remove it.
( while :; do : > "$FIFO" 2>/dev/null || break; sleep 0.05; done ) &
FEED=$!
for _ in $(seq 1 80); do [[ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 1 "http://127.0.0.1:$PORT/api/snapshot")" == 200 ]] && break; sleep 0.25; done
kill "$FEED" 2>/dev/null; wait "$FEED" 2>/dev/null; FEED=""
rm -f "$FIFO"
check "the new server becomes ready (/api/snapshot 200)" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "http://127.0.0.1:$PORT/api/snapshot")" 200
sleep 3
check "the new server stays the same process" "$(prop MainPID)" "$PID2"
echo "--- server log"; cat "$LOG"
exit "$FAILED"
