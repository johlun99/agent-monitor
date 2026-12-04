# AI-monitor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En lokal, passiv visning av Johans Claude Code-agenter (jobbar / väntar på dig / parkerad / klar) med fyra utbytbara animerade teman.

**Architecture:** En Node-tjänst läser `~/.claude` utan att skriva, gör om allt till `Snapshot` och skickar det över SSE på 127.0.0.1:4317. En Vite/Canvas-frontend bygger en `Scene` (med övergångar), och ett tema i taget ritar den med 30 fps-tak. Simulatorn ersätter servern vid test och screenshots.

**Tech Stack:** Node 22 LTS, TypeScript (strict), Vite, Vitest, tsx (bara för dev), Canvas 2D. Inga runtime-beroenden.

**Spec:** `docs/superpowers/specs/2026-12-02-ai-monitor-design.md`. Läs den. Visuell referens: `docs/superpowers/mockups/koncept-v2.html`
(öppna i Chrome och lägg till `#n=24&s=dell`, `#n=12&s=macbook` och så vidare).

## Global Constraints

- Node: `.nvmrc` = `22`. Kör alltid `source ~/.nvm/nvm.sh && nvm use` före `npm`. Systemets Node 18 får inte användas.
- Beroenden: runtime **inga**. Dev bara `typescript`, `vite`, `vitest` och `tsx`, installerade med `npm i -D -E` (exakta versioner). Lockfilen committas.
- Servern lyssnar **bara på `127.0.0.1`** (går inte att konfigurera). Port `4317`, kan ändras med env `PORT`.
- Serverkoden **skriver aldrig** under `~/.claude` och **läser aldrig** filer som slutar på `.key`.
- Inga nätverksanrop ut, ingen CDN, inga webbtypsnitt. Typsnitt: `-apple-system, system-ui, sans-serif` och mono `Menlo, "SF Mono", monospace`.
- Bärnsten `hsl(38 100% 62%)` används **bara** för `waiting`. Projektnyanser undviker alltid 25–55°.
- Parkerad: `waiting` i ≥ 8 h (`PARKED_AFTER_MS = 28_800_000`). Parkerade agenter är dämpade, i bärnsten utan puls och ligger i temats lugna zon.
- Rendering: 30 fps-tak som standard (`?fps=`), paus vid `visibilitychange`, `dpr = min(devicePixelRatio, 2)`.
- Övergångar: nya agenter tonas in, agenter som försvinner tonas ut i `FADE_OUT_MS = 1500` och positioner glider. Inget hoppar.
- Vyer (CSS-px): studio 2560×1440 @2, macbook 1728×1117 @2, dell 1440×2560 @1. Skala `s = min(w, h) / 360`.
- Antal: 0–30 agenter är huvudfallet. Röktesterna kör även 45.
- Varje tema: med 0 agenter visas en diskret text, "Inga agenter igång". När `scene.offline` är sant dämpas scenen och "offline" visas.
  En HUD med antal per läge syns alltid.
- Relativa importer har suffixet `.js` överallt (servern byggs med NodeNext).
- Git: arbeta i din tilldelade worktree och branch. Conventional Commits. **Inga `Co-Authored-By`-rader**, ingen push och rör inte `main`.

## Review Focus

1. **Stora transkript** (100 MB och mer) och många sessioner: den första läsningen är begränsad till 256 KB per fil och hela filer läses aldrig. Test: Task 2 `tail.test.ts › reads only last 256 KB of a big file`.
2. **Filer som skrivs samtidigt eller är trasiga** (halv `sessions/<pid>.json`, avhuggen JSONL-rad): de hoppas över i den omgången utan krasch och agenten kommer tillbaka nästa omgång. Test: Task 2 `source.test.ts › skips half-written session file without throwing`.
3. **Markdown, radbrytningar och långa texter** i `needs`, frågor och namn (t.ex. `**Väntar på dig:** …`) rensas till en rad med högst 140 tecken i källan och kortas till bredden i etiketterna. Test: Task 2 `text.test.ts` och Task 5 `truncateToWidth`.
4. **Fönstret flyttas mellan skärmar** (DPR 2 → 1 och liggande → stående): canvas och viewport räknas om, temat får `resize` och inga positioner blir kvar utanför. Test: Task 4 `canvas.test.ts › refits when dpr changes` och temarnas röktester (vybyte mitt i körningen).
5. **Path traversal mot den statiska servern** (`/../`, `%2e%2e`): ger 404 och läser aldrig utanför `dist/web`. Test: Task 3 `http.test.ts › rejects traversal`.

---

## Filstruktur

```
.nvmrc  package.json  package-lock.json  tsconfig.json  tsconfig.server.json  vite.config.ts  README.md
src/shared/model.ts            Agent, Snapshot, konstanter            (T1)
src/shared/color.ts            projectHue, AMBER                      (T1)
src/server/sources/source.ts   Source-gränssnitt                      (T1)
src/server/sources/claude/     tail, transcript, activity, text, paths, sessions, jobs, subagents, derive, index (T2; index-stub T1)
src/server/{sse,hub,http,main}.ts                                      (T3)
scripts/{dev,open}.mjs                                                 (T3)   scripts/shots.mjs (T6)   scripts/dump-snapshot.ts (T2)
src/web/index.html  src/web/{main,store,scene,simulator,loop,prefs,canvas}.ts   (T4)
src/web/layout/{geom,viewport}.ts (T1)   {bands,grid,ring,labels,text}.ts (T5)
src/web/themes/theme.ts (T1)   registry.ts + debug/ (T4)   deepsea/ (T6)   terminal/ (T7)   constellation/ (T8)   reef/ (T9)
test/...                       speglar src/.   test/support/{fakeCanvas,themeSmoke}.ts (T4)   test/fixtures/claude-home/ (T2)
docs/notes/claude-data.md      spikens fynd                           (T2)
```

---

### Task 1: Grund – projekt, delade typer, färg och viewport

**Files:**
- Create: `.nvmrc`, `package.json`, `tsconfig.json`, `tsconfig.server.json`, `vite.config.ts`, `README.md`
- Create: `src/shared/model.ts`, `src/shared/color.ts`, `src/server/sources/source.ts`, `src/server/sources/claude/index.ts` (stub)
- Create: `src/web/themes/theme.ts`, `src/web/layout/geom.ts`, `src/web/layout/viewport.ts`
- Test: `test/shared/color.test.ts`, `test/web/layout/viewport.test.ts`

**Interfaces:**
- Produces (exakt, de här kontrakten delas av alla senare tasks):

```ts
// src/shared/model.ts
export type AgentState = 'working' | 'waiting' | 'idle';
export interface Activity { tool: string; target?: string; at: number }
export interface SubAgent { id: string; description: string; active: boolean }
export interface Agent {
  id: string; source: 'claude-code'; name: string; project: string; cwd: string;
  kind: 'interactive' | 'background'; state: AgentState; activity?: Activity;
  waitingFor?: string; waitingSince?: number; parked: boolean; hasProcess: boolean;
  subagents: SubAgent[]; startedAt: number; lastActivityAt: number;
}
export interface Snapshot { at: number; agents: Agent[] }
export const PARKED_AFTER_MS = 8 * 60 * 60 * 1000;
export const DEFAULT_PORT = 4317;
export const FADE_OUT_MS = 1500;

// src/shared/color.ts
export const AMBER = 'hsl(38 100% 62%)';
export function projectHue(project: string): number;   // [0,360), aldrig inom [25,55]

// src/server/sources/source.ts
export interface Source { readonly id: string; snapshot(): Promise<Agent[]>; watchPaths(): string[] }

// src/server/sources/claude/index.ts  (stub: snapshot → [], watchPaths → [])
export interface ClaudeSourceOptions { home: string; now?: () => number; isAlive?: (pid: number) => boolean; permissionHeuristic?: boolean }
export function createClaudeCodeSource(opts: ClaudeSourceOptions): Source;

// src/web/layout/geom.ts
export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }

// src/web/layout/viewport.ts
export interface Viewport { w: number; h: number; dpr: number; orientation: 'landscape' | 'portrait'; s: number }
export function makeViewport(w: number, h: number, dpr: number): Viewport;   // dpr=min(dpr,2), s=min(w,h)/360
export const VIEWPORTS: Record<'studio' | 'macbook' | 'dell', { w: number; h: number; dpr: number }>;

// src/web/themes/theme.ts
export type ThemeId = 'deepsea' | 'terminal' | 'constellation' | 'reef' | 'debug';
export interface SceneAgent extends Agent { hue: number; appearedAt: number; stateChangedAt: number; prevState?: AgentState; leavingSince?: number }
export interface Scene {
  now: number; offline: boolean; agents: SceneAgent[];
  counts: { working: number; waiting: number; parked: number; idle: number };   // waiting exkluderar parkerade
  projects: { name: string; hue: number; agentIds: string[] }[];               // stabil ordning: första förekomst
}
export interface Layer { canvas: CanvasImageSource; ctx: CanvasRenderingContext2D; resize(w: number, h: number): void }
export interface ThemeEnv { createLayer(w: number, h: number): Layer }
export interface Theme {
  id: ThemeId; name: string;
  init(env: ThemeEnv): void; resize(v: Viewport): void;
  update(scene: Scene, dt: number): void; render(g: CanvasRenderingContext2D, scene: Scene, t: number): void;
  dispose(): void;
}
export type ThemeFactory = () => Theme;
```

- [ ] **Step 1: Skapa projektet.** `package.json`: `"private": true`, `"type": "module"`, `"engines": {"node": ">=22"}` och skripten
  `dev: node scripts/dev.mjs`, `build: tsc -p tsconfig.server.json && vite build`, `start: node dist/server/main.js`,
  `test: vitest run`, `typecheck: tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.server.json`,
  `open: node scripts/open.mjs`, `shots: node scripts/shots.mjs`. Installera dev-beroendena enligt Global Constraints.
  `tsconfig.json`: strict, ES2022, lib `ES2022`+`DOM`, module `ESNext`, moduleResolution `Bundler`, noEmit, include `src`, `test`, `scripts`.
  `tsconfig.server.json`: module/moduleResolution `NodeNext`, rootDir `src`, outDir `dist/server`, include `src/server/**` och `src/shared/**`, lib `ES2022` utan DOM.
  `vite.config.ts`: root `src/web`, `build.outDir: '../../dist/web'`, `emptyOutDir: true`, dev-servern på `127.0.0.1` med proxy för `/api` och `/events`
  till `http://127.0.0.1:4317`, samt `test: { include: ['test/**/*.test.ts'], environment: 'node' }` (sökvägen relativ till repots rot).
- [ ] **Step 2: Skriv de fallerande testerna**
  - `color.test.ts › projectHue is stable`: samma namn ger samma värde två gånger.
  - `color.test.ts › never in amber band`: för 10 000 slumpade namn (seedade) gäller `h < 25 || h > 55` och `0 <= h < 360`.
  - `color.test.ts › spreads hues`: 50 namn hamnar i minst 5 av sex 60°-hinkar.
  - `viewport.test.ts`: `makeViewport(1440,2560,1)` ger `{orientation:'portrait', s:4, dpr:1}`, och `makeViewport(2560,1440,3).dpr === 2`.
    `VIEWPORTS.dell` ger `{w:1440,h:2560,dpr:1}`.
- [ ] **Step 3: Kör** `npm test`. Förväntat: FAIL (modulerna saknas).
- [ ] **Step 4: Implementera** typerna ovan, `projectHue` (FNV-1a 32-bit → `h = hash % 330`, returnera `h < 25 ? h : h + 31`),
  `makeViewport` och `VIEWPORTS`, samt stubben `createClaudeCodeSource`. `README.md`: kom igång (`nvm use`, `npm i`, `npm run dev`, `npm start`, `npm run open`).
- [ ] **Step 5: Kör** `npm test && npm run typecheck`. Förväntat: PASS.
- [ ] **Step 6: Commit** `chore: scaffold project with shared model, color and viewport`

---

### Task 2: Claude Code-källan (läser `~/.claude`)

**Files:**
- Create: `src/server/sources/claude/{tail,transcript,activity,text,paths,sessions,jobs,subagents,derive}.ts`
- Modify: `src/server/sources/claude/index.ts` (ersätt stubben, behåll signaturen)
- Create: `scripts/dump-snapshot.ts`, `docs/notes/claude-data.md`, `test/fixtures/claude-home/**`
- Test: `test/server/claude/{tail,transcript,activity,text,paths,derive,source}.test.ts`

**Interfaces:**
- Consumes: `Agent`, `SubAgent`, `PARKED_AFTER_MS` (T1), `Source`, `ClaudeSourceOptions` (T1).
- Produces: `createClaudeCodeSource(opts: ClaudeSourceOptions): Source` med `id: 'claude-code'` och
  `watchPaths(): [<home>/sessions, <home>/jobs, <home>/projects]`. Interna moduler:
  - `createTailReader(opts?: { initialBytes?: number }): { read(path: string): Promise<string[]> }` (standard 262 144 byte)
  - `createTranscriptTracker(): { ingest(lines: string[]): void; summary(): TranscriptSummary }`
    där `TranscriptSummary = { lastTool?: {id; name; input; at}; pendingTool?: {id; name; input; since}; pendingQuestion?: {text; since};
    lastAssistantText?: {text; at}; titles: {custom?; ai?; agent?}; lastEventAt?: number }`
  - `summarizeToolInput(tool: string, input: Record<string, unknown>): string | undefined`
  - `cleanText(s: string, max = 140): string`
  - `projectSlug(cwd: string): string`, `projectName(cwd: string): string`
  - `deriveAgent(i: DeriveInput): Agent | null` där `DeriveInput = { session?: SessionInfo; job?: JobInfo; transcript?: TranscriptSummary; subagents: SubAgent[]; now: number; permissionHeuristic: boolean }`

- [ ] **Step 1: Spike.** Undersök riktiga `~/.claude` utan att skriva och utan att öppna `*.key`. Ta reda på
  (a) vilka `status`-värden `sessions/*.json` kan ha och om en behörighetsfråga syns där eller i transkriptet
  (sök i de senaste transkripten efter radtyper och fält som rör permission),
  (b) fälten `tempo`, `needs`, `needsAsk`, `updatedAt` och `jobs/<id>/timeline.jsonl`,
  (c) `parkedJobId` och slug-regeln.
  Skriv fynden i `docs/notes/claude-data.md` och avsluta med en rad: `permissionSignal: <fält och regel> | none`.
  Commit: `docs: document claude code data sources`.
- [ ] **Step 2: Fixtures.** Bygg en fejkad `test/fixtures/claude-home/` som täcker följande:
  - interaktiv `busy` med Edit plus tool_result
  - interaktiv `idle` vars sista text slutar med `?`
  - interaktiv med väntande `AskUserQuestion`
  - `spare: true`
  - död pid (999999)
  - session med `parkedJobId`
  - halvskriven sessions-JSON
  - jobb: `tempo: active` med `state: blocked`, `blocked` utan process 2 h gammalt, `blocked` utan process 3 dygn gammalt,
    `done` utan process, ett jobb med bara `needsAsk.text` och ett `needs` med markdown
  - sub-agent med `finished: true` och en aktiv
  - worktree-cwd
  - en `x.key`-fil som aldrig får läsas

  Testerna använder `now = Date.parse('2026-12-02T12:00:00Z')`, `isAlive` som en stub mot en mängd pids, och sätter mtime med `fs.utimes` i `beforeAll`.
- [ ] **Step 3: Skriv de fallerande testerna**
  - `tail › reads only last 256 KB of a big file`: 5 MB fil, spionera på lästa byte, ≤ 262 144 + en rad, alla rader är hela JSON.
    `› returns only new complete lines`, `› keeps partial trailing line until completed` och `› resets when file shrinks`.
  - `transcript`: senaste tool_use och dess `at`. Väntande tool_use rensas av matchande `tool_result.tool_use_id`. Väntande
    `AskUserQuestion` ger `pendingQuestion.text` = första frågans text. `custom-title` och `ai-title` fångas. Trasiga rader ignoreras.
  - `activity`, som tabell: `Read {file_path:'/a/b/Sync.php'}` → `'Sync.php'`. `Bash {command: 'x'.repeat(100)}` → 60 tecken + `'…'`.
    `Grep {pattern:'foo'}` → `'foo'`. `WebSearch {query:'q'}` → `'q'`. `Agent`/`Task {description:'d'}` → `'d'`. Okänt verktyg → `undefined`.
  - `text`: `cleanText('**Väntar på dig:** vilken väg\nvill du ta?')` → `'Väntar på dig: vilken väg vill du ta?'`. Backticks och rubrik-`#`
    tas bort. 300 tecken kortas till 140 som slutar på `'…'`.
  - `paths`: `projectSlug('/Users/x/personal/ai-monitor')` → `'-Users-x-personal-ai-monitor'`.
    `projectSlug('/Users/x/work/shop-api/.claude/worktrees/c')` → `'-Users-x-work-shop-api--claude-worktrees-c'`.
    `projectName` för samma worktree-cwd → `'shop-api'`.
  - `derive`, ett tabelltest per rad i specens 7.3:
    - tempo `active` med `state: blocked` → `working`
    - `blocked` → `waiting` med `needs`, annars `needsAsk.text`, annars `'Väntar på dig'`, och **aldrig** `detail`
    - `done` utan process → `null`
    - `waitingSince` = början av den aktuella blocked-följden i `timeline.jsonl`, annars `updatedAt`
    - parked exakt vid 8 h (`>=`) och `false` vid 7 h 59 min
    - `waitingSince` i framtiden → `parked: false`
    - interaktiv `idle` + `?` → `waiting` med sista meningen
    - väntande `AskUserQuestion` → `waiting` med frågan
    - `busy` med tool väntande i 10 s och heuristik av → `working`
    - samma med heuristik på (och bara om spiken gav `none`) → `waiting` med `'Vill köra: Bash npm test'`
    - om spiken hittade en explicit signal: ett test för den regeln
    - namnordning enligt specens 7.2
  - `source`, integration mot fixture-hemmet:
    - rätt mängd agent-id:n (spare, död pid och `parkedJobId` är uteslutna)
    - `skips half-written session file without throwing`
    - inga filer som slutar på `.key` öppnas (spionera på `fs/promises` `open`/`readFile`)
    - inga skrivande `fs`-anrop (`writeFile`, `appendFile`, `mkdir`, `rm`, `rename`, `utimes`, `open` med skrivflagga)
- [ ] **Step 4: Kör** `npm test -- test/server/claude`. Förväntat: FAIL.
- [ ] **Step 5: Implementera** modulerna med signaturerna ovan. `index.ts` slår ihop sessioner och jobb via `jobId`, läser transkriptet via en
  `TailReader` och en tracker per session (tillståndet sparas mellan anropen) och lägger till sub-agenter
  (aktiv = `finished !== true` och `.jsonl`-mtime < 2 min). `JSON.parse`-fel per fil fångas och filen hoppas över i den omgången.
- [ ] **Step 6: Kör** `npm test && npm run typecheck`. Förväntat: PASS.
- [ ] **Step 7: Mot riktig data.** `scripts/dump-snapshot.ts` skriver ut snapshoten för `~/.claude` (`npx tsx scripts/dump-snapshot.ts`).
  Kontrollera att levande sessioner och väntande jobb (färska och parkerade) stämmer med filerna och lägg till ett utdrag i `docs/notes/claude-data.md`.
- [ ] **Step 8: Commit** `feat(server): read claude code sessions, jobs and transcripts`

---

### Task 3: Server – hub, SSE och HTTP

**Files:**
- Create: `src/server/{sse,hub,http,main}.ts`, `scripts/dev.mjs`, `scripts/open.mjs`
- Test: `test/server/{sse,hub,http}.test.ts`

**Interfaces:**
- Consumes: `Source`, `createClaudeCodeSource` (T1-stub, T2-implementation), `Snapshot`, `DEFAULT_PORT`.
- Produces: HTTP på `127.0.0.1:${PORT ?? 4317}`:
  `GET /api/snapshot` → `Snapshot` (application/json).
  `GET /events` → `text/event-stream`, där första eventet skickas direkt och därefter ett vid varje ändring: `event: snapshot\ndata: <json>\n\n`.
  Livstecken: `event: alive\ndata: {"polledAt":<ms>}\n\n` var 5:e s (och direkt efter första snapshoten), där `polledAt` är när hubbens senaste poll blev klar.
  `GET /api/health` → `{"build":"<sekunder>","polledAt":<ms>}` (application/json, `build` = mtime i sekunder för `dist/server/main.js`).
  `GET /` och `/assets/*` → `dist/web`.
  - `formatSseEvent(event: string, data: unknown): string`
  - `createSnapshotHub(o: { source: Source; pollMs?: number; debounceMs?: number; now?: () => number }): { start(): void; stop(): void; current(): Snapshot; subscribe(l: (s: Snapshot) => void): () => void }`
  - `createHttpServer(o: { hub: ReturnType<typeof createSnapshotHub>; staticDir: string }): import('node:http').Server`

- [ ] **Step 1: Skriv de fallerande testerna**
  - `sse`: `formatSseEvent('snapshot', {a:1}) === 'event: snapshot\ndata: {"a":1}\n\n'`.
  - `hub` (fake timers och fake source):
    - skickar efter första pollningen
    - **skickar inte** när bara `at` ändrats
    - en fs-händelse ger en emit efter 150 ms och inte före (`debounceMs` 150)
    - `source.snapshot()` som kastar behåller senaste snapshot utan att krascha
    - pollar var 1000:e ms
  - `http` (port 0):
    - `server.address().address === '127.0.0.1'`
    - `/api/snapshot` ger JSON med rätt content-type
    - `/events` levererar en initial snapshot och sedan en till efter en ändring
    - `rejects traversal`: `/../../etc/passwd`, `/%2e%2e/%2e%2e/etc/passwd` och `/assets/..%2f..%2fpackage.json` → 404
    - `POST /` → 405
- [ ] **Step 2: Kör** `npm test -- test/server`. Förväntat: FAIL för de nya testerna.
- [ ] **Step 3: Implementera.** `hub`: `fs.watch` på `source.watchPaths()` (`recursive: true` för `projects`, fel ignoreras), debounce 150 ms
  plus polling 1000 ms, och jämförelse av `JSON.stringify(agents)`. `http`: statisk servering med `path.resolve` och kontroll att sökvägen
  börjar med `staticDir` samt enkel MIME-tabell. `main.ts`: `CLAUDE_HOME` (standard `~/.claude`), `PORT` och `PERMISSION_HEURISTIC=1` (av som standard, skickas vidare som
  `permissionHeuristic`). Hosten är hårdkodad till `127.0.0.1`.
  Skriv ut URL:en. `dev.mjs`: starta `tsx watch src/server/main.ts` och `vite`, och döda båda vid SIGINT.
  `open.mjs`: `open -na "Google Chrome" --args --app=http://127.0.0.1:<PORT>/?theme=<--theme>[&sim=<--sim>]`.
- [ ] **Step 4: Kör** `npm test && npm run typecheck`. Förväntat: PASS.
- [ ] **Step 5: Kontroll i verkligheten.** `npm run build && npm start` i bakgrunden. `curl -s 127.0.0.1:4317/api/snapshot` ger JSON.
  `lsof -nP -iTCP:4317 -sTCP:LISTEN` visar `127.0.0.1:4317`. Stoppa servern.
- [ ] **Step 6: Commit** `feat(server): serve snapshots over sse on localhost`

---

### Task 4: Webbens körmiljö – store, scene, simulator, loop, temaval, debug-tema och testkit

**Files:**
- Create: `src/web/index.html`, `src/web/{main,store,scene,simulator,loop,prefs,canvas}.ts`, `src/web/themes/registry.ts`, `src/web/themes/debug/index.ts`
- Create: `test/support/fakeCanvas.ts`, `test/support/themeSmoke.ts`
- Test: `test/web/{store,scene,simulator,loop,prefs,canvas}.test.ts`, `test/web/themes/debug.test.ts`

**Interfaces:**
- Consumes: alla typer i T1, `projectHue`, `makeViewport`, `VIEWPORTS`.
- Produces:
  - `createStore(o: { baseUrl: string; EventSourceImpl?: typeof EventSource; fetchImpl?: typeof fetch }): { current(): { snapshot: Snapshot | null; offline: boolean }; subscribe(l: () => void): () => void; close(): void }`
  - `createSceneBuilder(): { build(snapshot: Snapshot, offline: boolean, now: number): Scene }`
  - `createSimulator(o: { count: number; seed: number; start: number }): { snapshot(now: number): Snapshot }` (byter läge var 3000:e ms)
  - `startLoop(o: { fps: number; onFrame(t: number, dt: number): void; raf?: (cb: FrameRequestCallback) => number; doc?: Pick<Document, 'hidden' | 'addEventListener'> }): () => void`
  - `resolveThemeId(url: URL, storage: Storage | undefined, screenKey: string): ThemeId`, `saveThemeId(storage: Storage | undefined, screenKey: string, id: ThemeId): void`
  - `fitCanvas(canvas: { width: number; height: number }, w: number, h: number, dpr: number): Viewport`
  - `registerTheme(f: ThemeFactory): void`, `getThemeFactory(id: ThemeId): ThemeFactory`, `THEME_ORDER: ThemeId[] = ['deepsea','terminal','constellation','reef']`.
    Registret laddar teman med `import.meta.glob('./*/index.ts', { eager: true })`, och varje tema anropar `registerTheme` när det importeras.
    Inget tema behöver ändra någon delad fil.
  - Testkit: `createRecordingContext(): CanvasRenderingContext2D & { calls: number; nanCount: number }`, där `measureText` ger bredden
    `text.length × fontpx × 0.6`. `runThemeSmoke(f: ThemeFactory, o?: { frames?: number; counts?: number[] }): void` kör alla tre
    `VIEWPORTS` × counts (standard `[0,5,30,45]`) × frames (standard 120, `dt = 1/30`) via simulatorn, byter vy mitt i körningen och
    kontrollerar att inget undantag kastas och att `nanCount === 0`.

- [ ] **Step 1: Skriv de fallerande testerna**
  - `store`: hämtar `/api/snapshot` vid start. Ett `snapshot`-event uppdaterar och sätter `offline: false`. `error` ger `offline: true` och behåller senaste snapshot.
  - `scene`:
    - en ny agent får `appearedAt = now`
    - en borttagen agent ligger kvar med `leavingSince` i `FADE_OUT_MS` och tas sedan bort
    - ett lägesbyte sätter `stateChangedAt` och `prevState`
    - `counts.waiting` exkluderar parkerade
    - `projects` har en stabil ordning efter första förekomst
    - `hue === projectHue(project)`
  - `simulator`:
    - samma seed ger identiska snapshots över 10 steg
    - `count` respekteras
    - vid +3000 ms har exakt en agent bytt läge
    - vid `count >= 12` finns minst en parkerad (`waitingSince <= now - PARKED_AFTER_MS`) och minst en med sub-agenter
  - `loop`: 30 fps med fake-rAF i 60 Hz ger 30 `onFrame` per simulerad sekund. `hidden` ger inga anrop. När sidan blir synlig igen startar loopen med `dt <= 0.1`.
  - `prefs`: URL:ens `?theme=` vinner. Annars gäller `localStorage`-nyckeln `ai-monitor.theme.<w>x<h>`, annars `'deepsea'`. Ogiltigt värde ger standard.
    En `storage` som kastar ger ingen krasch.
  - `canvas › refits when dpr changes`: `fitCanvas(c,1440,2560,1)` ger `c.width 1440`. Därefter ger `(…,2560,1440,2)` `c.width 5120` och liggande orientering.
  - `debug › smoke`: `runThemeSmoke(debugFactory)`.
- [ ] **Step 2: Kör** `npm test -- test/web`. Förväntat: FAIL.
- [ ] **Step 3: Implementera.** `main.ts`:
  - canvas i helfönster med `fitCanvas` vid `ResizeObserver` och `matchMedia('(resolution: Xdppx)')`-ändring, följt av `theme.resize`
  - tangenterna `1`–`4` (THEME_ORDER), `T` (nästa) och `S` (växla simulator 24)
  - `?sim=N`, `?seed=N` (standard 1) och `?fps=N`
  - `dispose` på det gamla temat
  - `ThemeEnv.createLayer` med `OffscreenCanvas`

  Debug-temat ritar en cirkel per agent i dess nyans (bärnsten vid `waiting`) med namnet.
  Simulatorn använder de åtta projektnamnen från mockupen.
- [ ] **Step 4: Kör** `npm test && npm run typecheck`. Förväntat: PASS.
- [ ] **Step 5: Kontroll i verkligheten.** `npm run dev`, öppna `http://127.0.0.1:5173/?theme=debug&sim=12`. Agenterna rör sig och byter läge.
  Med servern igång och utan `sim` visas riktiga agenter.
- [ ] **Step 6: Commit** `feat(web): add scene, simulator, render loop and theme registry`

---

### Task 5: Layout-hjälpare

**Files:**
- Create: `src/web/layout/{bands,grid,ring,labels,text}.ts`
- Test: `test/web/layout/{bands,grid,ring,labels,text}.test.ts`

**Interfaces:**
- Consumes: `Point`, `Rect`, `VIEWPORTS`, `makeViewport` (T1).
- Produces:
  - `gridCells(count: number, area: Rect): Rect[]`. `cols = clamp(round(sqrt(count·w/h)), 1, count)`, `rows = ceil(count/cols)`, och sista raden delar bredden på sina celler.
  - `layoutBands(groups: Record<string, string[]>, bands: Record<string, [number, number]>, area: Rect): Map<string, { x: number; y: number; cellW: number; cellH: number }>`.
    Varje band är ett rutnät med `cols = clamp(round(sqrt(n·bw/bh)),1,n)`.
  - `ringPositions(count: number, center: Point, rx: number, ry: number, o?: { start?: number; twoRingsAbove?: number }): Point[]`.
    Två ringar (radie 1 och 0.6 omväxlande) när `count > twoRingsAbove` (standard 10).
  - `placeLabels(reqs: LabelRequest[], bounds: Rect): LabelPlacement[]`, där
    `LabelRequest = { id: string; anchor: Point; w: number; h: number; taskH: number; priority: number }` och
    `LabelPlacement = { id: string; x: number; y: number; showTask: boolean; hidden: boolean }`.
    `priority >= 100` (waiting) döljs aldrig.
  - `truncateToWidth(text: string, maxW: number, measure: (s: string) => number): string`

- [ ] **Step 1: Skriv de fallerande testerna**
  - `grid`: för varje vy och 1–8 celler ligger alla celler inom `area`, överlappar inte och är rätt till antalet. Stående med 3 celler ger 1 kolumn. Liggande med 3 ger 2 kolumner.
  - `bands`: varje punkt ligger inom sitt band. 24 id:n i ett band på dell ger 24 olika celler.
  - `ring`: n punkter ligger på ellipsen (tolerans 0.5 px). 12 med `twoRingsAbove: 10` ger exakt två radier.
  - `labels`: egenskapstest med seedade ankare för 5/12/24/30/45 etiketter × 3 vyer:
    - synliga placeringar överlappar inte parvis (utom de med `priority >= 100`)
    - alla ligger inom `bounds`
    - priority 100 är aldrig `hidden`
    - samma indata ger samma utdata
  - `text`: text som får plats lämnas orörd. Annars slutar den på `'…'` och `measure(result) <= maxW`. Tom sträng ger tom sträng.
- [ ] **Step 2: Kör** `npm test -- test/web/layout`. Förväntat: FAIL.
- [ ] **Step 3: Implementera.** `placeLabels`: girig algoritm i fallande prioritet. Kandidaterna är under, över, höger, vänster och därefter
  vertikala knuffar `±k·h/2` för k = 1..6. Om ingen plats finns provas samma kandidater utan uppgiftsraden (`showTask: false`). Om det
  fortfarande inte går blir etiketten `hidden`, utom vid `priority >= 100`, som placeras på den kandidat som överlappar minst.
- [ ] **Step 4: Kör** `npm test && npm run typecheck`. Förväntat: PASS.
- [ ] **Step 5: Commit** `feat(web): add layout helpers for bands, grids, rings and labels`

---

### Task 6: Tema Djuphavet och screenshots

**Files:**
- Create: `src/web/themes/deepsea/{index,background,jelly,positions}.ts`, `scripts/shots.mjs`
- Test: `test/web/themes/deepsea.test.ts`

**Interfaces:**
- Consumes: `Theme`, `Scene`, `ThemeEnv`, `Viewport` (T1). `registerTheme`, `runThemeSmoke`, `createSimulator`, `createSceneBuilder` (T4).
  `layoutBands`, `placeLabels`, `truncateToWidth` (T5). `AMBER` (T1).
- Produces (Revet återanvänder):
  - `createDeepSeaTheme(): Theme` (id `'deepsea'`, registreras)
  - `createSeaBackground(env: ThemeEnv): { resize(v: Viewport): void; render(g: CanvasRenderingContext2D, t: number): void }`
  - `drawJelly(g: CanvasRenderingContext2D, x: number, y: number, r: number, o: { hue: number; state: AgentState; parked: boolean; subagents: number; phase: number; t: number; alpha: number }): void`
  - `deepSeaTargets(scene: Scene, v: Viewport): Map<string, Point>`
  - `scripts/shots.mjs [--theme=<id>|all] [--counts=5,24]`: kör `npm run build`, startar `dist/server/main.js` med `PORT=4399` och tar
    för varje tema × vy × antal en bild med Chrome headless
    (`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless=new --hide-scrollbars --force-device-scale-factor=1 --window-size=W,H --virtual-time-budget=3000 --screenshot=shots/<tema>-<vy>-<n>.png "http://127.0.0.1:4399/?theme=..&sim=..&seed=1"`).
    Därefter stoppas servern. Använd http och inte `file://`, eftersom headless hänger på `file://`.

- [ ] **Step 1: Skriv de fallerande testerna**
  - `deepsea › smoke`: `runThemeSmoke(createDeepSeaTheme)`.
  - `deepsea › bands order`: för sim 24 i varje vy gäller `max(y waiting) < min(y working)`, `max(y working) < min(y idle)` och
    `max(y idle) <= min(y parked)`, och alla punkter ligger inom vyn.
- [ ] **Step 2: Kör.** Förväntat: FAIL.
- [ ] **Step 3: Implementera** enligt specens 8.2 och 8.3/1. `makeSea` och `jelly` i mockupen är riktningen:
  - band `waiting [0.08,0.26]`, `working [0.31,0.73]`, `idle [0.79,0.90]`, och parkerade på botten `[0.90,0.97]`
  - parkerade dämpade i bärnsten utan puls
  - etiketter via `placeLabels` (waiting får priority 100)
  - HUD: `N jobbar · N väntar på dig · N parkerade · N klara` (delar med 0 utelämnas, utom jobbar)
  - 0 agenter visar "Inga agenter igång"
  - offline visar scenen dämpad och texten "offline"
  - ljusstrimmor och partiklar i ett offscreen-lager med halv upplösning
- [ ] **Step 4: Kör** `npm test && npm run typecheck`. Förväntat: PASS.
- [ ] **Step 5: Visuell kontroll.** Kör `npm run shots -- --theme=deepsea` och öppna alla sex bilderna (Read-verktyget visar PNG).
  Inga etiketter får krocka och inget får hamna utanför skärmen. Det ska likna mockupen. Rätta och kör om. Lista bildernas sökvägar i rapporten.
- [ ] **Step 6: Commit** `feat(web): add deep sea theme and screenshot script`

---

### Task 7: Tema Terminalen

**Files:**
- Create: `src/web/themes/terminal/{index,rain,network,logpanel,crt,activityLog}.ts`
- Test: `test/web/themes/terminal.test.ts`, `test/web/themes/terminal-activity-log.test.ts`

**Interfaces:**
- Consumes: samma som T6 samt `ringPositions` (T5).
- Produces: `createTerminalTheme(): Theme` (id `'terminal'`).
  `createActivityLog(max = 200): { ingest(scene: Scene): void; lines(): LogLine[] }` där
  `LogLine = { at: number; agentId: string; name: string; hue: number; kind: 'tool' | 'wait' | 'resume' | 'done' | 'join' | 'exit'; verb: string; target: string }`.

- [ ] **Step 1: Skriv de fallerande testerna**
  - `activityLog`:
    - en ändrad `activity.at` ger en `tool`-rad med verb = verktyg och target
    - en övergång till `waiting` (inte parkerad) ger en `wait`-rad med `waitingFor`
    - `waiting → working` ger `resume`, `→ idle` ger `done`, en ny agent `join` och `leavingSince` ger `exit`
    - en oförändrad scen ger inga nya rader
    - taket `max` respekteras (äldsta tas bort)
  - `terminal › smoke`: `runThemeSmoke(createTerminalTheme)`.
- [ ] **Step 2: Kör.** Förväntat: FAIL.
- [ ] **Step 3: Implementera** enligt specens 8.3/2. `rainDraw`, `termNode`, `termLog` och CRT-blocket i mockupen är riktningen:
  - nätverket till vänster (60 %) och loggen till höger (40 %) när skärmen ligger, nätverket överst (58 %) och loggen nederst när den står
  - noder via `ringPositions`
  - `PARKED`-listan som en egen ruta längst ned i loggpanelen (dämpad bärnsten, `namn — waitingFor` kortat)
  - glitch högst var 6:e s i ≤ 140 ms
  - regnet i ett offscreen-lager med halv upplösning
  - HUD: `[N RUNNING] [N AWAITING INPUT] [N PARKED] [N IDLE]`
  - noddetiketter via `placeLabels`
- [ ] **Step 4: Kör** `npm test && npm run typecheck`. Förväntat: PASS.
- [ ] **Step 5: Visuell kontroll** med `npm run shots -- --theme=terminal` och sex bilder, som i T6 steg 5.
- [ ] **Step 6: Commit** `feat(web): add terminal theme`

---

### Task 8: Tema Konstellationen

**Files:**
- Create: `src/web/themes/constellation/{index,space,system}.ts`
- Test: `test/web/themes/constellation.test.ts`

**Interfaces:**
- Consumes: samma som T6 samt `gridCells` (T5).
- Produces: `createConstellationTheme(): Theme` (id `'constellation'`).
  `systemGeometry(cell: Rect, members: number, s: number): { sun: Point; sunR: number; orbits: number[]; tilt: number; farOrbit: number }`.

- [ ] **Step 1: Skriv de fallerande testerna**
  - `systemGeometry › fits cell`: för cellerna från `gridCells(1..8)` i varje vy och 1–12 medlemmar ligger varje bana (ellipsen `r × r·tilt`)
    och `farOrbit` inom cellen, och banorna är strikt växande.
  - `constellation › smoke`: `runThemeSmoke(createConstellationTheme)`.
- [ ] **Step 2: Kör.** Förväntat: FAIL.
- [ ] **Step 3: Implementera** enligt specens 8.3/3 och `c-space` i mockupen:
  - `tilt 0.45`, `rmax = min(cw·0.42, ch·0.36/tilt)`
  - vinkelhastighet: `working` `0.5/(1+k·0.3)` rad/s, `waiting` 0 med bärnstensringar, `idle` 0.05
  - svans 40 punkter när agenten jobbar
  - parkerade små och dämpade i bärnsten på `farOrbit` i cellens utkant, utan ringar
  - månar = sub-agenter, solens färg = projektets nyans
  - nebulosor och stjärnor i offscreen-lager
  - etiketter via `placeLabels`
- [ ] **Step 4: Kör** `npm test && npm run typecheck`. Förväntat: PASS.
- [ ] **Step 5: Visuell kontroll** med `npm run shots -- --theme=constellation`, som i T6 steg 5.
- [ ] **Step 6: Commit** `feat(web): add constellation theme`

---

### Task 9: Tema Revet

**Files:**
- Create: `src/web/themes/reef/{index,anemone,positions}.ts`
- Test: `test/web/themes/reef.test.ts`

**Interfaces:**
- Consumes: `createSeaBackground`, `drawJelly` (T6), `gridCells`, `placeLabels` (T5), samt samma som T6.
- Produces: `createReefTheme(): Theme` (id `'reef'`), `reefTargets(scene: Scene, v: Viewport): Map<string, Point>`.

- [ ] **Step 1: Skriv de fallerande testerna**
  - `reef › column order`: för sim 24 i varje vy och för varje projekt ligger väntande agenter ovanför de som jobbar, som i sin tur ligger
    ovanför anemonen. Klara och parkerade ligger inom ±(anemonens bredd + 3R) i x från anemonen på hyllans höjd, och alla ligger inom projektets cell.
  - `reef › smoke`: `runThemeSmoke(createReefTheme)`.
- [ ] **Step 2: Kör.** Förväntat: FAIL.
- [ ] **Step 3: Implementera** enligt specens 8.3/4 och `c-reef` i mockupen:
  - en cell per projekt
  - anemonen vid `(cx, cy + 0.38·ch)` med bredden `min(cw·0.14, ch·0.18, 44·s)`
  - `waiting` på `cy − 0.33·ch` och `working` på `cy − 0.10·ch`
  - klara och parkerade vilar på hyllan vid sidorna (parkerade dämpade i bärnsten utan puls)
  - trådar till anemonen
  - etiketter via `placeLabels`
- [ ] **Step 4: Kör** `npm test && npm run typecheck`. Förväntat: PASS.
- [ ] **Step 5: Visuell kontroll** med `npm run shots -- --theme=reef`, som i T6 steg 5.
- [ ] **Step 6: Commit** `feat(web): add reef theme`

---

### Task 10: Integration, granskning och manuellt test (orkestratorn, ingen sub-agent)

- [ ] **Step 1:** Med alla brancher mergade till `main`: kör `npm ci && npm test && npm run typecheck && npm run build`. Alla ska vara gröna.
- [ ] **Step 2:** `npm run shots -- --theme=all` ger 24 bilder. Gå igenom dem tillsammans med Johan.
- [ ] **Step 3:** Kör review-changes-skillen över hela `main` mot specen och åtgärda fynden.
- [ ] **Step 4:** Gå igenom specens manuella testplan (§12) med Johan. Mät CPU (Aktivitetskontroll) i helskärm på Studio Display, med riktvärdet ≤ 15 % av en kärna.
- [ ] **Step 5:** Efter Johans OK: ta bort Pixel Agents. Säkerhetskopiera `~/.claude/settings.json`, ta bort dess fem hook-poster och radera `~/.pixel-agents`.

---

## Körplan (sub-agenter, worktrees och vågor)

**Förberedelse av miljön (orkestratorn):** `nvm install 22`. Kontrollera `node -v` (v22.x) och att Chrome finns. Det finns ingen remote,
så steget "fetch och fast-forward" utgår.

**Worktree per task:** `git worktree add .claude/worktrees/<namn> -b feat/<namn> main` från senaste `main`, och sedan
`npm ci` i worktreen (från T1 och framåt).

| Våg | Task | Branch / worktree | Modell | Effort | Motivering |
|---|---|---|---|---|---|
| 0 | T1 Grund | `feat/scaffold` | sonnet | low | Mekaniskt. Alla exakta värden står i planen. |
| 1 | T2 Claude-källan | `feat/claude-source` | opus | high | Rörig riktig data, spike och heuristiker. Störst risk för fel som syns. |
| 1 | T3 Server | `feat/server` | sonnet | medium | Standard-Node: http, SSE och statiska filer. Säkerhetstesterna står i planen. |
| 1 | T4 Webbens körmiljö | `feat/web-runtime` | sonnet | high | Många små delar med tidslogik (övergångar, loop, simulator). |
| 1 | T5 Layout | `feat/layout` | opus | medium | Algoritmisk geometri och etikettplacering med egenskapstester. |
| 2 | T6 Djuphavet | `feat/theme-deepsea` | opus | high | Utseendet är prio 1, och det första temat sätter mönstret för de andra. |
| 3 | T7 Terminalen | `feat/theme-terminal` | opus | high | Favoriten och mest komplex: nätverk, logg, regn och CRT. |
| 3 | T8 Konstellationen | `feat/theme-constellation` | opus | medium | Ren geometri med tydlig mockup. |
| 3 | T9 Revet | `feat/theme-reef` | sonnet | high | Mest komposition av Djuphavets och layoutens delar. |
| 4 | T10 Integration | `main` | orkestratorn | – | Granskning och manuellt test med Johan. |

**Per våg** (enligt Johans arbetssätt):
1. Visa en förhandsvisning av utskicket (agent → task → branch → definition of done) och vänta på OK.
2. Kör parallellt, en sub-agent per task i sin worktree.
3. Varje task får en granskare enligt subagent-driven-development (spec-efterlevnad och kodkvalitet).
4. Visa en tabell med avvikelser från planen först, därefter de 10–20 viktigaste diff-raderna per task.
5. När Johan sagt OK mergas branchen med `git merge --no-ff feat/<namn>` till `main`, och worktreen tas bort. Historiken städas tillsammans med Johan efteråt.
