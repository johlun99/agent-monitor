#!/bin/bash
# Real end-to-end check that AI Monitor.app's server outlives the launcher (macOS only, not part of `npm test`).
#   bash scripts/e2e-app.sh <preloaded|fallback> [label] [port]
# Installs the app into a temp dir with a TEST label and a free port, starts it through LaunchServices
# (`open -n --env AI_MONITOR_DRY_OPEN=1`: no window), waits for the launcher process to exit, then requires that the server
# still answers every second for 10 s. Then `npm run stop` (with the label) must stop it. Cleans up fully (bootout, temp dirs).
#   preloaded: the job is loaded by install-app (the normal path).
#   fallback : install-app, then `launchctl bootout`, so the launcher has to bootstrap the job itself.
# Hard limits: the label must start with local.ai-monitor.test- (the real label is refused), port 4317 is refused,
# nothing under ~/.claude is touched (the server reads a copy of test/fixtures/claude-home via CLAUDE_HOME), no window opens.
# Run under `nvm use 22`.
set -u
MODE="${1:-}"
[[ "$MODE" == preloaded || "$MODE" == fallback ]] || { echo "usage: $0 <preloaded|fallback> [label] [port]" >&2; exit 2; }
REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO" || exit 2
LABEL="${2:-local.ai-monitor.test-$RANDOM$RANDOM}"
[[ "$LABEL" =~ ^local\.ai-monitor\.test-[A-Za-z0-9.-]+$ ]] || { echo "e2e-app: the label must match local.ai-monitor.test-[A-Za-z0-9.-]+ (never the real one): $LABEL" >&2; exit 2; }
PORT="${3:-$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')}"
[[ "$PORT" =~ ^[0-9]+$ && "$PORT" != 4317 ]] || { echo "e2e-app: bad port (4317 belongs to the real server): $PORT" >&2; exit 2; }
[[ "$(node --version)" == v22.* ]] || { echo "e2e-app: run under Node 22 (nvm use 22)" >&2; exit 2; }

T="$(mktemp -d /tmp/ai-monitor-e2e.XXXXXX)"
DEST="$T/apps"; LA="$T/LaunchAgents"; STATE="$T/state"; CH="$T/claude-home"; OUT="$T/open.out"
APP="$DEST/AI Monitor.app"
mkdir -p "$DEST" "$LA" "$STATE"; cp -R test/fixtures/claude-home "$CH"
TARGET="gui/$UID/$LABEL"
FAILED=0
ts() { date '+%H:%M:%S'; }
up() { curl -s -o /dev/null -w '%{http_code}' --max-time 1 "http://127.0.0.1:$PORT/api/snapshot"; }
loaded() { launchctl print "$TARGET" >/dev/null 2>&1 && echo yes || echo no; }
check() { if [[ "$2" == "$3" ]]; then echo "ok:   $1"; else echo "FAIL: $1 (got '$2', wanted '$3')"; FAILED=1; fi; }
cleanup() {
  echo "--- cleanup $(ts)"
  launchctl bootout "$TARGET" >/dev/null 2>&1
  echo "job loaded after cleanup: $(loaded)"
  rm -rf "$T"; [[ -e "$T" ]] && echo "temp dir remains: $T" || echo "temp dir removed"
  echo "port $PORT after cleanup: $(up)"
}
trap cleanup EXIT

echo "mode=$MODE label=$LABEL port=$PORT tmp=$T"
echo "--- build $(ts)"
[[ -f dist/server/main.js && -f dist/web/index.html ]] || npm run build >/dev/null 2>&1
ls dist/server/main.js dist/web/index.html || exit 1
echo "--- install $(ts)"
AI_MONITOR_STATE_DIR="$STATE" node scripts/install-app.mjs --dest="$DEST" --launch-agents-dir="$LA" --label="$LABEL" --port="$PORT" --claude-home="$CH" || exit 1
echo "after install: loaded=$(loaded) port=$(up)"
if [[ "$MODE" == fallback ]]; then
  launchctl bootout "$TARGET"; echo "bootout exit=$?"
  check "job is NOT loaded before the app starts" "$(loaded)" no
fi
echo "--- open -n via LaunchServices $(ts)"
open -n --env AI_MONITOR_DRY_OPEN=1 --stdout "$OUT" --stderr "$OUT" "$APP"; echo "open exit=$?"
START=$SECONDS; LPID=""
for _ in $(seq 1 150); do
  P="$(pgrep -f "$APP/Contents/MacOS/ai-monitor\$" | head -1)"
  [[ -n "$P" ]] && LPID="$P"
  [[ -z "$P" && -n "$LPID" ]] && break
  sleep 0.2
done
echo "launcher pid ${LPID:-none} exited at $(ts) (+$((SECONDS - START)) s)"
check "launcher process is gone" "$(pgrep -f "$APP/Contents/MacOS/ai-monitor\$" >/dev/null && echo running || echo gone)" gone
echo "dry-open output: $(cat "$OUT" 2>/dev/null)"
SPID="$(launchctl print "$TARGET" 2>/dev/null | sed -n 's/^	pid = //p')"
echo "server pid (launchd): ${SPID:-none}; process: $(ps -p "${SPID:-0}" -o command= 2>/dev/null)"
for s in 0 1 2 3 4 5 6 7 8 9 10; do
  CODE="$(up)"; ALIVE="$(kill -0 "${SPID:-0}" 2>/dev/null && echo yes || echo NO)"
  echo "$(ts) launcher exited +$s s: /api/snapshot -> $CODE (server pid alive: $ALIVE)"
  [[ "$CODE" == 200 ]] || FAILED=1
  sleep 1
done
check "job is still loaded" "$(loaded)" yes
if [[ "$MODE" == fallback ]]; then
  echo "server log: $(grep -c 'was not loaded in launchd' "$STATE/server.log") line(s) about the launcher loading the job"
  check "the launcher logged that it had to load the job" "$(grep -c 'was not loaded in launchd' "$STATE/server.log")" 1
fi
echo "--- npm run stop $(ts)"
npm run --silent stop -- --label="$LABEL"; echo "stop exit=$?"
sleep 1
check "port is closed after stop" "$(up)" 000
check "server pid is gone after stop" "$(kill -0 "${SPID:-0}" 2>/dev/null && echo alive || echo gone)" gone
echo "--- server log"; cat "$STATE/server.log"
[[ "$FAILED" == 0 ]] && echo "RESULT: PASS ($MODE)" || echo "RESULT: FAIL ($MODE)"
exit "$FAILED"
