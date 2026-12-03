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

## In the window

- Keys: `1`–`4` pick a theme (Djuphavet, Terminalen, Konstellationen, Revet), `T` cycles, `S` toggles the simulator.
- URL params: `?theme=<deepsea|terminal|constellation|reef>`, `?sim=<n>` (simulated agents), `?seed=<n>`, `?fps=<n>` (default 30).

## Environment

- `PORT`: server port (default 4317).
- `CLAUDE_HOME`: the Claude directory to read (default `~/.claude`).
- `AI_MONITOR_PARK_HOURS`: hours of waiting before an agent counts as parked (default 8, decimals allowed).
- `PERMISSION_HEURISTIC=1`: also treat a tool call left unanswered for 6 s as waiting for permission.
