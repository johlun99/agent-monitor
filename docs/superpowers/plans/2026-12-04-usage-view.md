# Usage-vy: genomförandeplan

> **För agenter:** OBLIGATORISK SKILL: superpowers:subagent-driven-development (rekommenderat) eller
> superpowers:executing-plans. Stegen använder kryssrutor (`- [ ]`).

**Mål:** Terminalen visar Claude-användningen: en panel med mätare för session och vecka, prognos, graf och "just nu",
som döljs med `U`, samt token-paket från varje arbetande agent in mot *localhost*, som alltid syns.

**Arkitektur:**
- Ett statusradsskript, som Claude Code kör, sparar `rate_limits` lokalt.
- Servern läser de filerna, räknar fram en prognos och summerar tokens ur transkripten i en egen loop med tidsbudget.
  Resultatet läggs i snapshoten (`Snapshot.usage`, `Agent.tokensPerMin`).
- Webben för det vidare till scenen. Terminalen ritar panelen och paketen.

**Teknik:** Node 22 och TypeScript (stdlib), Vite 8, Vitest 5, Canvas 2D. Statusradsskriptet är ren `.mjs` som också
måste fungera på Node 18.

**Spec:** `docs/superpowers/specs/2026-12-04-usage-view-design.md`, godkänd av Johan 2026-12-04. Mockup:
`.superpowers/brainstorm/32375-1796375620/content/usage-hybrid.html`. Den ignoreras av git och är bara en lokal
referens.

**Bas:** `feat/usage-view` ska ha **master efter merge av T15** (`fix/server-self-recovery`) inmergad innan första
dispatch. T15 ger `hub.lastPollAt()`, SSE-händelsen `alive`, `/api/health`, vakthunden (`STALL_MS = 30_000`) och
`store.ts` med offline vid inaktuell data.

## Globala krav
- Inga utgående nätverksanrop. Servern binder bara 127.0.0.1, med Host-skydd som i dag. Inga nya beroenden.
- Monitorn läser men skriver **aldrig** under `~/.claude`. Statusradsskriptet skriver bara i datakatalogen:
  `~/Library/Application Support/ai-monitor/usage/`, som kan ersättas med `AI_MONITOR_DATA_DIR`.
- Tester läser aldrig riktiga `~/.claude` eller den riktiga datakatalogen. De använder fixturer och temporära
  kataloger.
- Repot är **publikt**: inga riktiga arbets-, kund- eller projektnamn. Använd påhittade namn som `nordic-shop`,
  `shop-api`, `summer-site`, `studio-web`, `dev-env` och `fitness-store`.
- Användartexter på svenska och exakt som nedan. Kodkommentarer på engelska.
- Bärnsten `hsl(38 100% 62%)` är reserverad för "väntar på dig" och får inte användas för usage. Varningsrött är
  `hsl(352 100% 64%)`.
- CPU: renderprocessen högst 15 % av en kärna på 5K, med 30 fps-taket kvar. Navets pollning får inte bli långsammare;
  vakthunden startar om servern efter 30 s utan avslutad pollning.
- Tokens räknas som `input_tokens + output_tokens + cache_creation_input_tokens`, utan cache-läsningar. Varje
  `message.id` räknas en gång per session.
- Commits följer Conventional Commits, signeras automatiskt och får **inga `Co-Authored-By`- eller "Generated
  with"-rader**. Ingen push.

## Granskningsfokus
1. **Konstig indata till statusradsskriptet:** tom stdin, ogiltig JSON, `rate_limits` som saknas eller bara delvis
   finns, eller en datakatalog som inte går att skriva. Förväntat: en tom eller kort rad, exit 0, och ingen trasig
   fil. *Test i Task 1.*
2. **Stora transkript** (tiotals MB) som ändrats de senaste 5 h vid serverstart. Förväntat: första inläsningen sprids
   över flera steg inom `budgetMs`, och navets pollning påverkas inte. *Test i Task 3.*
3. **Fönstrens kanter:** `resetsAt` har passerat, mätningar från föregående fönster eller data äldre än 1 h.
   Förväntat: 0 % "nollställd", gamla mätningar ingår inte i prognosen, och inaktuell data dämpas utan prognos.
   *Test i Task 2.*
4. **Gammal server eller simulator utan usage:** snapshot utan `usage` och agenter utan `tokensPerMin`. Förväntat:
   panelen visar "Ingen usage-data än" och länkarna har dagens dekorativa paket. Inget kraschar och inga NaN.
   *Test i Task 5 och Task 7.*
5. **24 agenter som alla förbrukar mycket:** paketen följer taket 8 per länk och 150 totalt. *Test i Task 6.*

---

### Task 1: Statusradsskript och installationsutdrag

**Filer:**
- Skapa:
  - `scripts/statusline.mjs`
  - `scripts/statusline.d.mts`
  - `scripts/statusline-setup.mjs`, som anropas via `npm run statusline`
  - `test/scripts/statusline.test.ts`
- Ändra:
  - `package.json` (skriptet `statusline`)
  - `README.md` (nytt avsnitt "Usage: statusraden")

**Gränssnitt (produceras):** följande exporteras från `scripts/statusline.mjs`.
- `parseRateLimits(input: unknown): Limits | undefined`, där
  `Limits = { fiveHour: { pct: number; resetsAt: number }; sevenDay: { pct: number; resetsAt: number } }` och
  `resetsAt` är i ms.
  - Tål `five_hour`/`fiveHour`, `seven_day`/`sevenDay`, `used_percentage`/`usedPercentage` och
    `resets_at`/`resetsAt`.
  - `resetsAt` kan vara ett tal i sekunder (< 1e12), ett tal i ms, eller en ISO-sträng.
  - Om något fönster saknas returneras `undefined`.
- `formatStatusLine(l: Limits | undefined, now: number): string`. Ger `⏱ 64 % ↻1h12m · v 18 %`, eller `''` utan
  data. Nedräkningen är `↻<h>h<mm>m`, eller `↻<m>m` under 1 h.
- `writeUsage(dir: string, l: Limits, now: number): void`.
  - Skriver `latest.json` atomiskt (`.tmp` + `renameSync`) som
    `{ at: now, fiveHour: { pct, resetsAt }, sevenDay: { pct, resetsAt } }`.
  - Lägger till en rad i `samples.jsonl` (`{ at, five: pct, seven: pct }`) bara om procenten skiljer sig från sista
    raden.
  - Rensar rader äldre än 8 dygn när filen är större än 256 KB.
- `dataDir(env, home): string`. Ger `env.AI_MONITOR_DATA_DIR`, annars
  `<home>/Library/Application Support/ai-monitor/usage`. Kastar om sökvägen ligger under `<home>/.claude`.
- När skriptet körs direkt:
  1. läser stdin (högst 1 MB);
  2. om `AI_MONITOR_STATUSLINE_DEBUG_KEYS=1`: skriver `stdin-keys.json` med en sorterad lista över alla
     nyckelsökvägar, till exempel `rate_limits.five_hour.used_percentage`, **utan värden**;
  3. tolkar, skriver, skriver ut raden och avslutar med 0 i alla lägen (try/catch runt allt).

- [ ] **Steg 1: Fallerande tester.** Skriv dem i `test/scripts/statusline.test.ts`.
  - `parseRateLimits` för snake_case-indata i sekunder ger
    `{ fiveHour: { pct: 64, resetsAt: 1796400000000 }, sevenDay: { pct: 18, resetsAt: … } }`.
  - camelCase och ms ger samma resultat. En ISO-sträng tolkas.
  - Saknas `seven_day` blir resultatet `undefined`. Detsamma gäller `null`, `'x'` och `{}`.
  - `formatStatusLine` med `now` = resetsAt − 72 min ger exakt `⏱ 64 % ↻1h12m · v 18 %`. Med 5 min kvar blir
    nedräkningen `↻5m`. Med `undefined` blir det `''`.
  - `writeUsage` i en temp-katalog:
    - `latest.json` har exakt formen ovan;
    - två anrop med samma procent ger 1 rad i `samples.jsonl`, ändrad procent ger 2 rader;
    - ingen `.tmp` finns kvar efteråt.
  - `dataDir` med ett hem under `/Users/x` och utan env ger rätt sökväg. `AI_MONITOR_DATA_DIR=/Users/x/.claude/u`
    kastar.
  - Kör skriptet som process, med `spawnSync(process.execPath, [script], { input, env: { AI_MONITOR_DATA_DIR: tmp } })`:
    - giltig indata ger stdout `⏱ … ` och status 0;
    - tom indata ger status 0, stdout `''` och ingen fil;
    - ogiltig JSON ger status 0;
    - en katalog som inte går att skriva (`chmod 500`) ger status 0;
    - med debugflaggan innehåller `stdin-keys.json` `rate_limits.five_hour.used_percentage` men inte värdet `64`.
  - Själva körningen tar under 300 ms (generös gräns för CI-brus).
- [ ] **Steg 2:** `npx vitest run test/scripts/statusline.test.ts`. Förväntat: FAIL.
- [ ] **Steg 3: Implementera.** Bara synkron fs och inga beroenden. Använd inga Node 22-specifika API:er, så att
  Node 18 fungerar.
- [ ] **Steg 4: `scripts/statusline-setup.mjs`** skriver ut `settings.json`-utdraget
  `"statusLine": { "type": "command", "command": "\"<node22>\" \"<repo>/scripts/statusline.mjs\"" }`, med
  `process.execPath` (verifiera v22) och repots absoluta sökväg. Dessutom skriver det ut en färdig `!`-rad som Johan
  kan klistra in. Raden lägger in nyckeln med `node -e`, efter en säkerhetskopia till
  `~/Library/Application Support/ai-monitor/backup/`. Finns redan en `statusLine` skriver skriptet en varning i
  stället för utdraget. Det läser `~/.claude/settings.json` men skriver aldrig dit själv. Test:
  - utdraget innehåller `statusline.mjs` och en sökväg till Node 22;
  - med en fejkad settings-fil som redan har `statusLine` blir det en varning.
- [ ] **Steg 5:** `npx vitest run test/scripts/statusline.test.ts`. Förväntat: PASS. Därefter `npm test`.
- [ ] **Steg 6: README.** Beskriv vad skriptet gör, `npm run statusline`, datakatalogen och att inget skickas någonstans.
- [ ] **Steg 7:** `git commit -m "feat: add a statusline script that saves Claude's rate limits locally"`.
- [ ] **Kontrollpunkt (controller, inte implementeraren):**
  1. Johan lägger in utdraget med debugflaggan påslagen.
  2. Controllern läser `stdin-keys.json`, bekräftar fältnamnen och slår av flaggan.
  3. Avviker namnen justeras `parseRateLimits` och testerna i en följdcommit innan Task 2 dispatchas.

### Task 2: Gränser, prognos och datamodell (server, rena funktioner)

**Filer:**
- Skapa:
  - `src/server/usage/limits.ts`
  - `test/server/usage/limits.test.ts`
- Ändra:
  - `src/shared/model.ts`

**Gränssnitt (produceras):** följande läggs till i `src/shared/model.ts`, ordagrant.
```ts
export interface UsageWindow { pct: number; resetsAt: number }
export interface UsageLimits {
  session: UsageWindow; week: UsageWindow & { evenPacePct: number };
  updatedAt: number; stale: boolean;
  projection?: { ratePerHour: number; hitsAt?: number; beforeReset: boolean };
}
export interface UsageBucket { at: number; byProject: Record<string, number> }
export interface Usage {
  limits?: UsageLimits;
  burn: { bucketMs: number; buckets: UsageBucket[]; nowPerMin: number };
  top: { agentId: string; tokensPerMin: number }[];
}
// Agent: + tokensPerMin?: number      Snapshot: + usage?: Usage
export const USAGE_STALE_MS = 60 * 60_000;
```
- `computeLimits(latest: RawLatest, samples: Sample[], now: number): UsageLimits`.
  `RawLatest = { at: number; fiveHour: UsageWindow; sevenDay: UsageWindow }` och
  `Sample = { at: number; five: number; seven: number }`.
- `createLimitsReader(dir: string): { read(now: number): Promise<UsageLimits | undefined> }`. Läser om `latest.json`
  och `samples.jsonl` bara när filens `mtimeMs` ändrats. Saknas filen eller är den trasig blir resultatet
  `undefined`.

Regler, i rätt ordning:
1. Om `resetsAt <= now` blir fönstrets `pct` 0, och nästa `resetsAt` räknas inte fram.
2. `stale = now - updatedAt > USAGE_STALE_MS`.
3. `evenPacePct = clamp((now - (week.resetsAt - 7 dygn)) / 7 dygn * 100, 0, 100)`.
4. Prognosen räknas fram bara om allt detta gäller:
   - datan är inte inaktuell;
   - det finns minst 2 mätningar med `at >= max(now - 60 min, session.resetsAt - 5 h)`, alltså inklusive gränsen;
   - mätningarna spänner minst 10 min.

   Prognosen är en linjär regression av `five` mot tiden, med `ratePerHour` i %/h.
   - Är `ratePerHour <= 0` finns ingen `hitsAt`, och `beforeReset` är false.
   - Annars är `hitsAt = now + (100 - pct) / ratePerHour h` och `beforeReset = hitsAt < session.resetsAt`.

- [ ] **Steg 1: Fallerande tester** med exakta värden.
  - pct 64, resetsAt now + 72 min, mätningar 40 % (−60 min), 52 % (−30 min), 64 % (now) ger `ratePerHour` 24,
    `hitsAt` now + 90 min och `beforeReset` false.
  - Samma mätningar med resetsAt now + 120 min ger `beforeReset` true, eftersom 100 % nås 30 min före nollställningen. Mätningar 34/49/64 ger rate 30, `hitsAt`
    now + 72 min och `beforeReset` false (lika med reset räknas som false). Mätningar 28/46/64 ger rate 36, `hitsAt`
    now + 60 min och `beforeReset` true.
  - resetsAt now − 1 ger pct 0 och ingen prognos.
  - updatedAt now − 61 min ger `stale` true och ingen prognos.
  - Mätningar från före fönstrets start ignoreras.
  - Bara 1 mätning, eller ett spann under 10 min, ger ingen prognos.
  - `evenPacePct`: när halva veckan har gått blir värdet 50.
  - `createLimitsReader`: en saknad katalog ger `undefined`. Ändrad mtime ger nya värden, oförändrad mtime ger ingen
    ny läsning (spionera på `readFile`).
- [ ] **Steg 2:** `npx vitest run test/server/usage/limits.test.ts`. Förväntat: FAIL.
- [ ] **Steg 3: Implementera** `limits.ts` och typerna i `model.ts`.
- [ ] **Steg 4:** samma körning. Förväntat: PASS. Därefter `npm test && npm run typecheck`.
- [ ] **Steg 5:** `git commit -m "feat(server): read rate limits and project when the session limit is reached"`.

### Task 3: Token-summering ur transkripten (server)

**Filer:**
- Skapa:
  - `src/server/usage/tokens.ts`
  - `test/server/usage/tokens.test.ts`
  - fixturer under `test/fixtures/usage-home/projects/…`, med påhittade namn
- Ändra: inga befintliga filer. Använd `projectName` från `src/server/sources/claude/paths.ts`.

**Gränssnitt (produceras):**
- `parseUsageLine(line: string): UsageLine | undefined`, där
  `UsageLine = { id: string; at: number; tokens: number; cwd?: string; sidechain: boolean }`.
  - Gäller bara `type === 'assistant'` med `message.id` och `message.usage`.
  - `tokens` är summan av de tre fälten. Saknade fält räknas som 0.
  - Ogiltig rad eller ogiltigt datum ger `undefined`.
- `createTokenTracker(o: { projectsDir: string; now?: () => number; windowMs?: number; budgetMs?: number })`, med
  standardvärdena `windowMs` 5 h och `budgetMs` 200. Returnerar:
  - `step(): Promise<void>`: en arbetsomgång som högst tar `budgetMs`;
  - `perSession(now: number): Map<string, number>`: tokens per minut, medelvärde över de senaste 2 min, avrundat till
    närmaste 100. Bara sessioner med ett värde över 0 ingår;
  - `buckets(now: number, bucketMs: number, count: number): TokenBucket[]`: äldst först, `at` är hinkens start.
    `TokenBucket = { at: number; byProject: Record<string, number> }` definieras lokalt i `tokens.ts`, eftersom Task 2
    skapar `UsageBucket` parallellt. Typerna är strukturellt lika, och Task 4 använder dem som `UsageBucket`;
  - `nowPerMin(now: number): number`: alla sessioner, 2 min, avrundat till närmaste 100.
- **Filer:**
  - `projects/<dir>/<sessionId>.jsonl` hör till sessionen `<sessionId>`.
  - `projects/<dir>/<sessionId>/subagents/agent-*.jsonl` hör **till föräldern** `<sessionId>`.
  - Bara filer vars `mtimeMs` är nyare än `now - windowMs` tas med.
- **Läsning:**
  - Första gången läses filen bakifrån i block om 256 KB, tills en rad med `at < now - windowMs` hittas eller filen
    tar slut. Därefter läses bara nya bytes, och en ofullständig sista rad sparas till nästa omgång.
  - Arbetet pausas när `budgetMs` har gått, även mitt i en fil, och fortsätter vid nästa `step()`.
- **Regler:**
  - Rader med `sidechain` i en förälders fil hoppas över.
  - Dubbletter tas bort via `id` per session, och mängden rensas när fönstret flyttas.
  - Projektet är `projectName(cwd)`, eller `'övriga'` om `cwd` saknas.
  - Hinkar per minut äldre än fönstret kastas.

- [ ] **Steg 1: Fallerande tester**, med en fejkad klocka och en fixturkatalog som kopieras till en temp-katalog.
  - `parseUsageLine` för en assistentrad med `usage` 1200/300/500 och `cache_read` 90000 ger `tokens` 2000.
  - En användarrad ger `undefined`. Detsamma gäller trasig JSON.
  - Två rader med samma `message.id` räknas en gång.
  - En `isSidechain`-rad i förälderns fil räknas inte. En rad i `subagents/agent-a1.jsonl` räknas till förälderns
    session.
  - `cwd` `/Users/x/work/nordic-shop/.claude/worktrees/x` ger projektet `nordic-shop`. Saknad `cwd` ger `'övriga'`.
  - `perSession`: 6000 tokens inom de senaste 2 min ger 3000. 50 tokens ger 0, och sessionen tas inte med.
  - `buckets(now, 300000, 60)` har längd 60 och staplar per projekt. Rader äldre än 5 h ingår inte.
  - **Budget:**
    1. En fixtur på 3 MB och en fejkad klocka som går fram 50 ms per läst block, med `budgetMs` 200, gör att
       `step()` returnerar innan filen är läst.
    2. Efter fler anrop till `step()` stämmer summan exakt med en fullständig läsning.
  - En fil som dyker upp efter första `step()` kommer med i nästa.
  - En ofullständig sista rad räknas först när den är komplett.
- [ ] **Steg 2:** `npx vitest run test/server/usage/tokens.test.ts`. Förväntat: FAIL.
- [ ] **Steg 3: Implementera** med `fs/promises` (open, read med position, stat och readdir). Inga synkrona anrop.
- [ ] **Steg 4:** samma körning. Förväntat: PASS. Därefter `npm test && npm run typecheck`.
- [ ] **Steg 5:** `git commit -m "feat(server): count tokens per minute from transcripts within a time budget"`.

### Task 4: Usage-tjänst, navet och main (server)

**Filer:**
- Skapa:
  - `src/server/usage/index.ts`
  - `test/server/usage/service.test.ts`
- Ändra:
  - `src/server/hub.ts`
  - `src/server/main.ts`
  - `test/server/hub.test.ts`
  - `README.md`

**Gränssnitt:**
- Konsumerar `computeLimits`/`createLimitsReader` från Task 2 och `createTokenTracker` från Task 3.
- Producerar `createUsageService(o: { projectsDir: string; dataDir: string; now?: () => number; stepMs?: number; recomputeMs?: number })`
  med standardvärdena `stepMs` 1000 och `recomputeMs` 5000. Returnerar:
  - `start(): void`: kör en egen `setInterval` som anropar `tracker.step()`, med skydd mot överlapp;
  - `stop(): void`;
  - `current(): UsageState | undefined`, där `UsageState = { usage: Usage; perAgent: Map<string, number> }`. Det
    beräknade objektet sparas och byts **högst var `recomputeMs`:e millisekund** (samma objektidentitet emellan).

  `usage.burn` byggs med `bucketMs` 300 000 och 60 hinkar. `top` fylls i av navet.
- Navet: `createSnapshotHub({ source, usage?: { current(): UsageState | undefined } })`. Efter varje pollning:
  - `agents` får `tokensPerMin` för de id:n som finns i `perAgent`;
  - `usage.top` blir de 4 levande agenterna med högst takt;
  - `snapshot = { at, agents, usage }`.

  Nyckeln för att upptäcka ändringar inkluderar `usage`. `lastPollAt` och T15:s vakthund ändras inte.
- `main.ts`:
  - `dataDir` kommer från `process.env.AI_MONITOR_DATA_DIR` eller standardvärdet (samma regel som `dataDir` i Task
    1; återanvänd den inte från scripts/, utan skriv en liten motsvarighet i `src/server/config.ts`).
  - `projectsDir` är `<CLAUDE_HOME>/projects`.
  - Tjänsten startas efter navet och stoppas i `shutdown()`.

- [ ] **Steg 1: Fallerande tester.**
  - **Tjänsten**, med fejkade tracker och läsare via injektion eller små temp-filer:
    - `current()` ger samma objekt inom 5 s och ett nytt efter 5 s;
    - `step()` överlappar inte när en omgång tar längre än `stepMs`.
  - **Navet:**
    - en agent vars id finns i `perAgent` får `tokensPerMin`, andra får det inte;
    - `top` innehåller bara levande agenter, högst 4, sorterade;
    - utan `usage`-option är snapshoten oförändrad mot i dag (ingen `usage`-nyckel);
    - **SSE-frekvens:** med en pollning per sekund i 10 s, oförändrade agenter och en usage som ändras vid varje
      beräkning blir det högst 3 nya snapshots (start, 5 s och 10 s);
    - en `usage`-tjänst vars tracker hänger påverkar inte `lastPollAt`.
- [ ] **Steg 2:** `npx vitest run test/server/usage/service.test.ts test/server/hub.test.ts`. Förväntat: FAIL.
- [ ] **Steg 3: Implementera.**
- [ ] **Steg 4:** samma körning. Förväntat: PASS. Därefter `npm test && npm run typecheck && npm run build`.
- [ ] **Steg 5:** Verifiera manuellt mot fixturer: `CLAUDE_HOME=test/fixtures/usage-home AI_MONITOR_DATA_DIR=<tmp med latest.json> PORT=<ledig> node dist/server/main.js`.
  `curl /api/snapshot` ska innehålla `usage.burn.buckets` med längd 60 och `limits.session.pct`.
- [ ] **Steg 6: README.** Datakatalogen, `AI_MONITOR_DATA_DIR`, vad som räknas som tokens och att usage-fälten
  uppdateras högst var 5:e sekund.
- [ ] **Steg 7:** `git commit -m "feat(server): add usage and tokens per minute to the snapshot"`.

### Task 5: Webbens grund, med scen, simulator, `U` och val som sparas

**Filer:**
- Ändra:
  - `src/web/themes/theme.ts`
  - `src/web/scene.ts`
  - `src/web/simulator.ts`
  - `src/web/themeSwitch.ts`
  - `src/web/prefs.ts`
  - `src/web/main.ts`
- Test:
  - `test/web/themeSwitch.test.ts`
  - `test/web/prefs.test.ts`
  - `test/web/scene.test.ts`
  - `test/web/simulator.test.ts`

**Gränssnitt:**
- Konsumerar typerna från Task 2.
- Producerar:
  - `Scene` + `usage?: Usage` och `usagePanel: boolean`. `SceneAgent` ärver `tokensPerMin` från `Agent`.
  - `KeyAction` + `{ kind: 'usage' }` för tangenten `u`, med samma regler för upprepning och modifierare som andra
    tangenter.
  - `loadUsagePanel(storage: Storage | undefined): boolean`, som ger true som standard, och
    `saveUsagePanel(storage, on: boolean): void`, med nyckeln `ai-monitor.usagePanel` och try/catch.
  - `SceneBuilder.build(snapshot, offline, now, usagePanel = true)`, som för vidare `snapshot.usage`.
  - Simulatorn ger `usage` och `tokensPerMin`, deterministiskt per seed:
    - arbetande agenter får 300–8000 tokens per minut, andra inget;
    - session 20–95 %, vecka 5–60 %;
    - minst en simulering med seed 7 ska ge `projection.beforeReset` true.

- [ ] **Steg 1: Fallerande tester.**
  - `keyAction({ key: 'u', … })` ger `{ kind: 'usage' }`, liksom `'U'`. `repeat` eller `metaKey` ger `undefined`.
  - `loadUsagePanel(undefined)` ger true. Efter `save(false)` ger load false, och storage som kastar ger true.
  - `build` för vidare `usage` och `tokensPerMin`. Utan `usage` blir `scene.usage` `undefined` och `usagePanel` true.
  - Simulatorn med seed 7 är deterministisk, värdena ligger inom intervallen, och vänta-, inaktiv- och parkerade
    agenter saknar `tokensPerMin`.
- [ ] **Steg 2:** `npx vitest run test/web/themeSwitch.test.ts test/web/prefs.test.ts test/web/scene.test.ts test/web/simulator.test.ts`.
  Förväntat: FAIL.
- [ ] **Steg 3: Implementera.** I `main.ts` växlar `U` `usagePanel`, sparar valet och skickar det till `build`.
  Tangenten fungerar i alla teman, men bara Terminalen ritar något.
- [ ] **Steg 4:** samma körning. Förväntat: PASS. Därefter `npm test && npm run typecheck`.
- [ ] **Steg 5:** `git commit -m "feat(web): carry usage into the scene and toggle the panel with U"`.

### Task 6: Terminalen, med token-paket och takt på etiketterna

**Filer:**
- Ändra:
  - `src/web/themes/terminal/network.ts` (`drawLink` med paket)
  - `src/web/themes/terminal/nodes.ts`
  - `src/web/themes/terminal/labels.ts`
  - `src/web/themes/terminal/placement.ts` (etikettens bredd)
- Test: `test/web/themes/terminal.test.ts`, med temakitets fejkade canvas.

**Gränssnitt:**
- Konsumerar `SceneAgent.tokensPerMin` från Task 5.
- Producerar, exporterat från `network.ts`:
  - `packetCount(tokensPerMin: number): number` = `tpm <= 0 ? 0 : min(8, max(1, round(1 + 2.5 * log10(tpm / 100))))`;
  - `packetTravelS(tpm) = clamp(3.2 - 0.35 * tpm / 1000, 1.1, 3.2)`;
  - `capPackets(counts: number[], total = 150): number[]`, som skalar ned proportionellt med golvet 1 för de som har
    något.
- Producerar, exporterat från `labels.ts`: `formatRate(tpm: number): string`. Under 1000 blir det `"800/min"`, annars
  en decimal och k, till exempel `"5.1k/min"`.

**Beteende:**
- En arbetande agent **med** `tokensPerMin` får paket som går **in**, från noden mot navet, i nodens färg. De ersätter
  dagens två dekorativa utgående paket.
- Det ljusa paketet efter ett verktygsanrop finns kvar.
- **Utan** `tokensPerMin`, alltså en gammal server, finns dagens dekorativa paket kvar.
- Vänta, inaktiv och parkerad ger inga nya paket. Ändringar i antal tonas över cirka 0,5 s.
- Etiketter på arbetande agenter med takt visar `formatRate` högerjusterat på namnraden, i lägre alfa. Bredden ingår i
  måttet till `placeLabels`.

- [ ] **Steg 1: Fallerande tester.**
  - `packetCount`: 0 ger 0, 100 ger 1, 1000 ger 4, 5000 ger 5, 20000 ger 7 och 50000 ger 8.
  - `capPackets`: 24 gånger 8 summerar till högst 150, och varje värde som var över 0 är minst 1.
  - `formatRate`: 800 ger `"800/min"`, 5100 ger `"5.1k/min"` och 12400 ger `"12.4k/min"`.
  - Rendering av en scen med en arbetande agent med `tokensPerMin` 5000:
    - rektanglar i paketfärgen ritas mellan nodens och navets koordinater, och deras position närmar sig navet över
      tiden (t och t + 0,5 s);
    - samma agent i vänteläge får inga paket efter tonade 0,5 s;
    - en arbetande agent **utan** `tokensPerMin` ritar dagens två dekorativa utgående paket, samma ritanrop som före
      ändringen.
  - Etikettens bredd blir större med takt än utan.
  - Inga NaN i ritanropen (kitets kontroll).
- [ ] **Steg 2:** `npx vitest run test/web/themes/terminal.test.ts`. Förväntat: FAIL.
- [ ] **Steg 3: Implementera.**
- [ ] **Steg 4:** samma körning. Förväntat: PASS. Därefter `npm test && npm run typecheck`.
- [ ] **Steg 5:** `git commit -m "feat(terminal): show tokens as packets flowing into localhost"`.

### Task 7: Terminalen, med usage-panelen, layout och `U`

**Filer:**
- Skapa:
  - `src/web/themes/terminal/usagePanel.ts`
  - `test/web/themes/terminal-usage.test.ts`
- Ändra:
  - `src/web/themes/terminal/network.ts` (`terminalAreas`)
  - `src/web/themes/terminal/index.ts`
  - `README.md`

**Gränssnitt:**
- Konsumerar `Scene.usage` och `Scene.usagePanel` från Task 5.
- Producerar:
  - `terminalAreas(v: Viewport, usageShare = 0): TerminalAreas`, som får `usage?: Rect`.
    - `usageShare` går från 0 till 1, så att övergången kan tonas, cirka 400 ms.
    - Landskap: loggens spalt delas, med loggen överst på `1 - 0.6 * usageShare` av höjden och usage under.
    - Porträtt: loggytan delas på samma sätt, med usage längst ner i full bredd.
    - Vid `usageShare` 0 är resultatet identiskt med dagens.
  - `createUsagePanel(): { draw(g, area: Rect, usage: Usage | undefined, v: Viewport, now: number, alpha: number): void }`.
  - Rena formateringsfunktioner (exporterade):
    - `formatClock(ms)` ger `"HH:MM"`;
    - `formatIn(ms)` ger `"om 1 h 12 min"` eller `"om 35 min"`;
    - `formatResetWeek(ms)` ger `"tor 09:00"` (svenska veckodagar: `mån tis ons tor fre lör sön`);
    - `formatProjection(p, session, now)` ger enligt texterna nedan, eller `undefined`;
    - `meterColor(pct)` ger fosforgrönt under 70, `rgba(235,255,245,1)` för 70–90 och `hsl(352 100% 64%)` över 90.

**Texter (exakt):**
- Rubrik: `$ claude usage --watch` med `uppdaterad HH:MM` till höger.
- Session: `SESSION`, och raden `reset HH:MM · om X h Y min`.
- Prognos före reset (rött): `▲ +31 %/h → 100 % kl 13:25, 35 min före reset`.
- Prognos efter reset (dämpat): `+12 %/h · räcker till reset`.
- Vecka: `WEEK`, och raden `reset tor 09:00 · jämn takt: 57 %` + ` · du ligger under` eller ` · du ligger över`.
- Graf: `TOKENS/MIN · senaste 5 h`, med `nu 12.4k` till höger.
- Just nu: `just nu: <namn> 5.1k · …`, med upp till 4 levande agenter i nodfärg.
- Utan `limits`: `Ingen usage-data än`, och en dämpad rad `Lägg till statusraden: npm run statusline`. Grafen och
  just nu visas ändå.
- Inaktuell data: mätarna har alfa 0,45 och ingen prognos visas.
- Spökfält: rött streckat från `pct` till där prognosen hamnar vid nollställningen, avkortat vid 100.

**Graf:** staplar för de 4 största projekten under de senaste 5 h, i projektfärg (`projectHue`), samt "övriga" i
dämpat grönt. Skalan är 0 till max av staplarna, avrundat uppåt.

- [ ] **Steg 1: Fallerande tester.**
  - Formatering:
    - `formatIn(72 min)` ger `"om 1 h 12 min"` och `formatIn(35 min)` ger `"om 35 min"`.
    - `formatResetWeek` för en torsdag 09:00 ger `"tor 09:00"`.
    - `formatProjection` med rate 31, `hitsAt` 13:25 och reset 14:00 ger
      `"▲ +31 %/h → 100 % kl 13:25, 35 min före reset"`. Med `beforeReset` false blir det
      `"+31 %/h · räcker till reset"`.
    - `meterColor`: 69, 70, 90 och 91 ger rätt färger.
  - Layout för `VIEWPORTS` (studio, macbook, dell) med `usageShare` 1:
    - `usage` och `log` överlappar inte och ligger inom vyn;
    - med `usageShare` 0 är resultatet identiskt med före ändringen (ögonblicksbild av rektanglarna).
  - Rendering med usage, utan `limits` och inaktuell: inga NaN. Texten `Ingen usage-data än` ritas utan `limits`.
    Ingen bärnsten förekommer bland fillStyle-värdena.
  - `U`: en scen med `usagePanel` false ger `usageShare` 0 efter toningen, och loggen får hela höjden.
- [ ] **Steg 2:** `npx vitest run test/web/themes/terminal-usage.test.ts`. Förväntat: FAIL.
- [ ] **Steg 3: Implementera.** Panelen följer loggpanelens typografi (`MONO`, `phosphor`, `phosphorDim`) och
  ramstil. Skala med `v.s`.
- [ ] **Steg 4:** samma körning. Förväntat: PASS. Därefter `npm test && npm run typecheck && npm run build`.
- [ ] **Steg 5: Visuell kontroll.** `npm run shots -- --theme=terminal --counts=9,24`. Öppna `terminal-studio-9`,
  `terminal-macbook-24` och `terminal-dell-9` med Read-verktyget och jämför med mockupen. Inget ska överlappa, och
  inget ska hamna utanför vyn.
- [ ] **Steg 6: README.** Tangenten `U` och vad panelen visar.
- [ ] **Steg 7:** `git commit -m "feat(terminal): add the usage panel, toggled with U"`.

---

## Ordning och vågor
- **Våg 1, parallellt:** Task 1, 2 och 3 rör olika filer. Därefter kommer kontrollpunkten för fältnamnen.
- **Våg 2, parallellt:** Task 4 (server) och Task 5 (webb) rör olika filer. Båda behöver typerna från Task 2.
- **Våg 3, i följd:** Task 6 och sedan Task 7. Båda ändrar `network.ts`.
- **Efter våg 3:**
  1. Slutgranskning med review-skillen.
  2. `npm run build` i huvudcheckouten (den som appen kör från) innan appen startas om; launchern bygger bara om när
     `dist/` saknas och `install-app` bygger inte, så annars kör den gamla servern och webben kvar.
  3. Johan lägger in statusraden på riktigt (`npm run statusline`).
  4. `npm run install-app` och manuellt test:
     - panelen visas och döljs med `U`;
     - paketen följer en agent som förbrukar mycket;
     - prognosen syns;
     - offline och simulatorn `S` fungerar;
     - alla tre skärmarna;
     - CPU-mätning på Studio Display när Johan är på kontoret.
