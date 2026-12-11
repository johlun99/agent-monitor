# ai-monitor

Local app that visualizes running Claude Code agents (Node server + Vite/Canvas frontend). The server reads
`~/.claude` read-only and listens only on 127.0.0.1.

## Getting started

```sh
nvm use          # Node 22 (.nvmrc)
npm i
npm run build    # build the server and the web app into dist/
npm start        # run the built app on http://127.0.0.1:4317
npm run open     # open it in a Chrome app window (needs npm start)
```

## Scripts

- `npm run open [-- --theme=<id> --sim=<n> --profile-dir=<dir>]`: opens the running server in a Chrome app window.
  Without `--theme` each screen uses the theme it remembers. Chrome runs with its own profile (default
  `~/Library/Application Support/ai-monitor/chrome-profile`), without extensions, and remembers the window
  placement separately. That profile has its own localStorage, so the theme memory starts fresh once.
- `npm run dev`: server and Vite with reload. The UI is at http://127.0.0.1:5173 (not 4317).
- `npm run shots [-- --theme=<id>|all --counts=5,24]`: screenshots of every theme × 3 views into `shots/`
  (all themes by default).
- `npm test`, `npm run typecheck`.

## App shortcut

`npm run install-app` (under `nvm use 22`) builds `~/Applications/AI Monitor.app` (`--dest=<dir>` for another folder; it
replaces an existing bundle and prints the path) and the LaunchAgent that runs the server,
`~/Library/LaunchAgents/local.ai-monitor.server.plist`. Start the app from the Dock, Spotlight or Launchpad: if nothing
answers on the port it asks launchd to start the server, waits for the page and opens the window with `scripts/open.mjs`
(it builds `dist/` first when that is missing; see the recovery section below). The server is a launchd job, not a child of the app: macOS ends the child processes of a
GUI app when the app quits, and the launcher quits as soon as the window is open, so a server it started itself would
die within seconds. The job has `RunAtLoad` false and no `KeepAlive`: nothing starts at login, only when you start the
app. Its log is `~/Library/Logs/ai-monitor/server.log`. The repo, Node, port and label are baked in
(`--port=<n>`, `--label=<label>` and `--launch-agents-dir=<dir>` are for tests; `AI_MONITOR_STATE_DIR` moves the log;
`AI_MONITOR_DRY_OPEN=1` prints the Chrome command instead of running it, only the value `1` counts). If the baked Node
is gone (a patch upgrade under nvm) the launcher and the server fall back to nvm's Node 22, then to a v22 `node` on PATH;
if the repo moved it shows an alert, and you run `npm run install-app` again from the new location.

macOS may show a notification about a new background item the first time: it is this LaunchAgent, and it is listed under
*System Settings → General → Login Items* (turning it off there stops the app from starting the server).

AI Monitor.app is a background app (`LSUIElement`): it has no Dock icon while it starts (it is only running for a
second), and the Chrome window it opens is the thing you see. To keep a shortcut in the Dock, drag `AI Monitor.app`
from `~/Applications` into the Dock (or launch it from Spotlight or Launchpad). Being a background app also matters
technically: macOS unloads a launchd job that a regular GUI app loaded when that app quits, but not one loaded by a
background app, so the server outlives the launcher. `npm run install-app` additionally loads the job into launchd
itself (not started), and launchd loads it again at every login; if it is not loaded (after `npm run stop -- --unload`,
for instance) the app loads it at its next start and writes a line about it to the log.

- Stop the server: `npm run stop` (SIGTERM to the job; the next app start starts it again). It says so if the server is
  not running via the app: a server started with `npm start` is stopped with Ctrl-C in its terminal. `npm run stop --
  --unload` boots the job out of launchd instead.
- Uninstall: `npm run uninstall-app` (boots the job out, removes the plist and the app, which it only does for a bundle
  with `CFBundleIdentifier` `local.ai-monitor`). It keeps the log (`~/Library/Logs/ai-monitor/`) and the Chrome profile
  (`~/Library/Application Support/ai-monitor/chrome-profile`) and prints their paths.
- `npm run e2e-app -- <preloaded|fallback>` is the real check (macOS, not part of `npm test`) that the server outlives the
  launcher: it installs into temp dirs with a test label and a free port, starts the app through LaunchServices in dry-run
  mode and requires the server to keep answering for 10 s after the launcher exited, then stops and cleans up.
- `npm run e2e-watchdog` is the real check (macOS, not part of `npm test`) of the recovery below: it installs into temp
  dirs with a test label, makes the poll hang on a FIFO and requires launchd to give the server a new pid that answers.
- `npm run make-icon` re-renders `assets/icon.svg` with Chrome headless into `assets/AppIcon.icns` (PNGs in `shots/icon/`).

## Linux (Omarchy)

Needs Node 22, bash, curl, systemd (`systemctl --user`) and `notify-send`, plus a Chromium-based browser (`chromium`,
`google-chrome-stable`, `google-chrome` or `brave`, first one found; `AI_MONITOR_BROWSER=<name or absolute path>` picks
another). With mise, put Node 22 first on `PATH` for each command:

```sh
export PATH="$(mise where node@22)/bin:$PATH"
npm i && npm run build && npm run install-app
```

- `npm run install-app` writes the launcher and the server wrapper, bakes in the repo, Node, port and label, and runs
  `systemctl --user daemon-reload`. Options: `--data-dir=<dir>`, `--unit-dir=<dir>`, `--applications-dir=<dir>`,
  `--label=<label>`, `--port=<n>`, `--claude-home=<dir>` (the last ones are for tests).
- Start "AI Monitor" from the app launcher (the `.desktop` entry). If nothing answers on the port it starts the systemd
  user unit, waits for the page and opens the window with `scripts/open.mjs`. The unit is not enabled: nothing starts
  at login, only when you start the app. If the server is unhealthy or from an older build, the launcher restarts it.
  A stalled poll makes the server ask systemd for a restart itself (`systemctl --user restart`).
- `npm run stop` runs `systemctl --user stop` on the unit. `--unload` exists only on macOS.
- `npm run uninstall-app` stops the unit and removes the unit, the `.desktop` entry, the launcher, the wrapper and the
  icon (only files it wrote). It keeps the log, the Chrome profile and the usage data and prints their paths.
- `npm run e2e-linux` is the real check (Linux, not part of `npm test`): it installs a test unit into
  `$XDG_RUNTIME_DIR/systemd/user` (temp dirs for the rest), starts it through the launcher in dry-run mode, requires the
  server to keep answering, makes the poll hang on a FIFO and requires systemd to give it a new `MainPID`, then cleans up.
- `npm run make-icon`, `npm run e2e-app` and `npm run e2e-watchdog` run on macOS only.

| What | macOS | Linux |
|---|---|---|
| Usage data | `~/Library/Application Support/ai-monitor/usage` | `$XDG_DATA_HOME/ai-monitor/usage` |
| Chrome profile | `~/Library/Application Support/ai-monitor/chrome-profile` | `$XDG_DATA_HOME/ai-monitor/chrome-profile` |
| Settings backup | `~/Library/Application Support/ai-monitor/backup` | `$XDG_DATA_HOME/ai-monitor/backup` |
| Launcher and server script | inside `AI Monitor.app` | `$XDG_DATA_HOME/ai-monitor/bin/` |
| Log | `~/Library/Logs/ai-monitor/server.log` | `$XDG_STATE_HOME/ai-monitor/server.log` |
| Service | `~/Library/LaunchAgents/<label>.plist` | `$XDG_CONFIG_HOME/systemd/user/<label>.service` |
| App shortcut | `~/Applications/AI Monitor.app` | `$XDG_DATA_HOME/applications/ai-monitor.desktop` |

The XDG defaults are `~/.local/share`, `~/.local/state` and `~/.config`.

## Usage: statusraden

`scripts/statusline.mjs` is a Claude Code `statusLine` command. On every refresh Claude Code sends the session JSON
on stdin; the script picks out the 5 h and weekly rate limits, prints a short line (`⏱ 64 % ↻1h12m · v 18 %`) and
saves the numbers for the usage view. It never throws, always exits 0 and uses only synchronous fs (Node 18 works).

`npm run statusline` (under `nvm use 22`) prints the `statusLine` snippet for `~/.claude/settings.json` and a
ready-to-paste `!` line that backs the file up to `~/Library/Application Support/ai-monitor/backup/` and adds the
key. The script itself only reads that file; you run the line. If a `statusLine` already exists it warns instead.
On Linux, run it with Node 22 first on `PATH` (`PATH="$(mise where node@22)/bin:$PATH" npm run statusline`); the backup
goes to `$XDG_DATA_HOME/ai-monitor/backup/` (default `~/.local/share/ai-monitor/backup/`). The server reads
`XDG_DATA_HOME` from the systemd user manager's environment, not from your shell: if you set it in your shell, set it
there too (for example in `~/.config/environment.d/`), or not at all.

Data goes to `~/Library/Application Support/ai-monitor/usage/` on macOS and `$XDG_DATA_HOME/ai-monitor/usage/` (default `~/.local/share/ai-monitor/usage/`) on Linux (`AI_MONITOR_DATA_DIR` overrides it; never under
`~/.claude`): `latest.json` and `samples.jsonl` (a row only when a percentage changes; rows older than 8 days are pruned once the file grows past 256 KB).
Nothing is sent anywhere. `AI_MONITOR_STATUSLINE_DEBUG_KEYS=1` also writes `stdin-keys.json`, the key paths of the
input without values, to confirm the field names.

The server reads that directory (`latest.json`, `samples.jsonl`) for the limits and counts tokens per minute from the
transcripts under `<CLAUDE_HOME>/projects`. Tokens are `input_tokens + output_tokens + cache_creation_input_tokens`;
cache reads are not counted, and each `message.id` counts once per session. Subagent tokens go to the parent session.
The usage fields of the snapshot (`usage`, `tokensPerMin`) are recomputed and broadcast at most every 5 seconds.

### After updating

After pulling or merging into the checkout the app runs from, run `npm run build` there (under `nvm use 22`), then
reopen AI Monitor. The launcher only rebuilds when `dist/` is missing and `install-app` does not build, so without this
the old server and web keep running and the usage panel does not appear. With the new build in place the launcher sees
the new build id at `/api/health` and restarts the server. Only then add the statusline (`npm run statusline`).

## Recovery: stall watchdog, health-checked launcher

After a macOS sleep every filesystem call of the server once stopped completing while the network still worked: the
poll never finished, `/api/snapshot` served old data and the window stayed grey. Libuv cannot be fixed from here, so
the server notices and restarts itself:

- **Watchdog.** Every 5 s the server checks when its latest poll finished. If that is more than 30 s ago it logs a line
  (including the open resources, for example `FSReqPromise×3 TCPServerWrap×1`) and runs `launchctl kickstart -k
  gui/<uid>/<label>` (the label comes from `AI_MONITOR_LAUNCHD_LABEL`, set in the LaunchAgent plist). launchd sends
  SIGTERM and starts the server again, so there is still no `KeepAlive` and no start at login. Without the label (for
  example under `npm start`) or if the kickstart fails it logs why and exits with status 1. A gap of more than 15 s between
  two checks means the Mac slept: the clock starts over instead of firing. Every log line is `<ISO time> ai-monitor: <text>`
  in `~/Library/Logs/ai-monitor/server.log`.
- **Live signal.** `/events` sends `event: alive` every 5 s with `{"polledAt": <ms>}` (the time of the latest finished
  poll). The window marks itself offline when `polledAt`, or every event, is older than 30 s.
- **Missing build.** `/` answers `503` with `Webbappen är inte byggd – kör npm run build` when `dist/web/index.html`
  does not exist (other missing files stay 404). `npm run build` ends with `scripts/check-build.mjs`, which fails if
  `dist/server/main.js` or `dist/web/index.html` is missing.
- **The app fixes a broken server.** When started, AI Monitor.app builds `dist/` if it is incomplete (also when a server is
  running: files are read per request), and if the server answers `/api/snapshot` but not `GET /` within 2 s it runs
  `launchctl kickstart -k` and waits up to 15 s for the page before it opens the window. If that fails it shows an alert
  with the log path.
- **Rebuilding while the server runs.** The server reads `dist/web` per request, so a rebuild swaps the page under a
  server that still runs the old code (an old server sends no `alive` events, so the new page would go offline). The
  server therefore reports a build id at `GET /api/health` (`{"build":"<seconds>","polledAt":<ms>}`: the mtime of its own
  `dist/server/main.js`, which every `npm run build` rewrites). At the next app start the launcher compares it with the
  file on disk and restarts a server that is missing `/api/health` or reports another build.

## In the window

- Keys: `1`–`4` pick a theme (Djuphavet, Terminalen, Konstellationen, Revet), `T` cycles, `S` toggles the simulator,
  `U` shows or hides the usage panel (saved in `localStorage` as `ai-monitor.usagePanel`; shown by default).
- The usage panel (Terminalen only, under the log: right column on the landscape screens, full width at the bottom in
  portrait) shows `$ claude usage --watch` with:
  - `SESSION` and `WEEK` meters (green, white-hot from 70 %, red above 90 %), their reset times, and the session
    projection: red with a red dashed ghost bar when the session hits 100 % before its reset
    (`▲ +31 %/h → 100 % kl 13:25, 35 min före reset`), dim otherwise (`+12 %/h · räcker till reset`); the week meter
    has a marker for even pace (`jämn takt`) and says whether you are under or over it. Data older than 1 h dims the
    meters and hides the projection. Without data from the statusline it says `Ingen usage-data än` and how to add it;
  - `TOKENS/MIN · senaste 5 h`: stacked bars per 5 minutes for the four biggest projects in their colours, the rest in
    dim green;
  - `just nu`: up to four agents burning tokens right now, in their node colours.

  `U` eases the panel open or closed in about 0.4 s; hidden, the log has the whole column. The token packets on the
  network are always shown.
- URL params: `?theme=<deepsea|terminal|constellation|reef>`, `?sim=<n>` (simulated agents), `?seed=<n>`, `?fps=<n>` (default 30).

## Environment

- `PORT`: server port (default 4317).
- `CLAUDE_HOME`: the Claude directory to read (default `~/.claude`).
- `AI_MONITOR_DATA_DIR`: where the usage data lives (default `~/Library/Application Support/ai-monitor/usage/` on macOS, `$XDG_DATA_HOME/ai-monitor/usage/` on Linux; never under `~/.claude`).
- `AI_MONITOR_PARK_HOURS`: hours of waiting before an agent counts as parked (default 8, decimals allowed).
- `PERMISSION_HEURISTIC=1`: also treat a tool call left unanswered for 6 s as waiting for permission.
