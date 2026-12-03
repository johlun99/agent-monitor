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
answers on the port it builds `dist/` when that is missing, asks launchd to start the server, waits for it and opens the
window with `scripts/open.mjs`. The server is a launchd job, not a child of the app: macOS ends the child processes of a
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
- `npm run make-icon` re-renders `assets/icon.svg` with Chrome headless into `assets/AppIcon.icns` (PNGs in `shots/icon/`).

## In the window

- Keys: `1`–`4` pick a theme (Djuphavet, Terminalen, Konstellationen, Revet), `T` cycles, `S` toggles the simulator.
- URL params: `?theme=<deepsea|terminal|constellation|reef>`, `?sim=<n>` (simulated agents), `?seed=<n>`, `?fps=<n>` (default 30).

## Environment

- `PORT`: server port (default 4317).
- `CLAUDE_HOME`: the Claude directory to read (default `~/.claude`).
- `AI_MONITOR_PARK_HOURS`: hours of waiting before an agent counts as parked (default 8, decimals allowed).
- `PERMISSION_HEURISTIC=1`: also treat a tool call left unanswered for 6 s as waiting for permission.
