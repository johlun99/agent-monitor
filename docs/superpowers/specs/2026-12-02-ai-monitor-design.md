# AI-monitor – design

Datum: 2026-12-02 · Status: utkast för godkännande

## 1. Syfte och varför

En passiv "ambient"-app som ligger på en av Johans tre skärmar hela dagen och visar
**hur många AI-agenter som jobbar, vad de gör just nu och vilka som väntar på honom**.
Prio 1 är att den är **behaglig och rolig att titta på**, med animationer.

Den ersätter Pixel Agents, som ska avinstalleras. Skälen var:

1. **Ingen tredjepart ska övervaka datorn.** Allt ska vara egen kod som körs lokalt.
2. **Estetiken:** Pixel Agents färgpalett kändes för platt. Vi vill ha djup, ljus, glöd och lager.
3. **Stabiliteten:** Pixel Agents blev buggig med flera agenter igång samtidigt. Här är många
   samtidiga agenter huvudfallet och inget kantfall.

## 2. Mål

1. Visa alla levande Claude Code-sessioner på den här Macen: terminal, desktop-appen och
   bakgrundsjobb, plus deras sub-agenter.
2. Per agent visas namn, projekt, läge (**jobbar / väntar på dig / klar**), vad den gör just nu
   (senaste verktyg och mål) och dess sub-agenter.
3. **"Väntar på dig" är det enda som drar blicken till sig** (bärnsten och puls) och visar vad agenten väntar på.
4. **Fyra utbytbara teman** för samma data: Djuphavet, Terminalen (Johans favorit),
   Konstellationen och Revet.
5. Snyggt på alla tre skärmarna (CSS-pixlar = punkter):
   | Skärm | Orientering | Punkter | DPR |
   |---|---|---|---|
   | Studio Display 5K | liggande | 2560×1440 | 2 |
   | MacBook (inbyggd) | liggande | 1728×1117 | 2 |
   | Dell U2719DC | **stående** | 1440×2560 | 1 |
   Layouten ska anpassa sig efter formatet (bred eller hög), inte bara skalas om.
6. Robust med **0–30 agenter** samtidigt: inga etiketter som krockar, inget utanför skärmen och inga hopp.
7. Lätt att ha igång hela dagen: max 30 fps som standard, pausar när fönstret är dolt och
   rimlig CPU-användning på 5K.
8. **Förberett för Codex:** datakällor är utbytbara, så att Codex senare kan läggas till som en ny källa
   (`~/.codex/sessions`) utan att temana eller modellen behöver ändras.

## 3. Icke-mål (v1)

- Att faktiskt läsa Codex-data (bara förberett).
- Molnsessioner (claude.ai/code m.fl.).
- Att interagera med agenter (svara, godkänna, fokusera terminal). Appen är ren visning.
- Ljud och notiser.
- Mac-app eller paketering. Ett tunt Swift-skal (WKWebView) kommer som ett **senare** steg och kräver Xcode.
- Autostart vid inloggning (kommer med Swift-skalet).
- Historik eller statistik över tid.

## 4. Anti-mål (sådant som gör projektet misslyckat även om det "fungerar")

- Appen **skriver aldrig** i `~/.claude` och ändrar aldrig Claude Code-konfigurationen. Inga hooks.
- **Inga nätverksanrop ut**, ingen telemetri och inga CDN-resurser när appen körs. Allt är lokalt buntat,
  och bara systemtypsnitt används.
- Servern lyssnar **bara på 127.0.0.1**.
- Visningen får inte stressa: glitch och blink används sparsamt, och bärnsten är **reserverad** för "väntar på dig".
- Appen får inte bli instabil med många agenter, till exempel genom överlappande etiketter eller positioner som hoppar.

## 5. Begränsningar och miljö

- macOS (Apple M5 Pro, 48 GB). Chrome och Safari finns. Xcode finns inte (bara Command Line Tools).
- **Node 22 LTS** via `nvm`, låst med `.nvmrc`. Systemets Node 18 får inte längre säkerhetsuppdateringar och används inte.
- **Få och välkända beroenden.** Runtime: inga. Servern använder bara Node-standardbiblioteket och
  frontenden egen Canvas 2D-kod. Dev: `typescript`, `vite`, `vitest` och `tsx`. Fler kräver motivering.
- Git: feature-branches i worktrees under `.claude/worktrees/<namn>`. Inga `Co-Authored-By`-rader och ingen push.

## 6. Tillvägagångssätt (valt i samtalet)

| | Alternativ | Avvägning |
|---|---|---|
| **1 ✅** | **Lokal webbapp**: Node-tjänst och Canvas-frontend i TypeScript, visad i ett Chrome-fönster i app-läge | Mockuparna går att flytta in direkt, iterationen är snabbast, arbetet går att dela upp på sub-agenter och beroendena är få. Nackdel: det är ett webbläsarfönster och ingen riktig app. |
| 2 | Som 1 men i Electron | Ger en riktig app, men är stort (~200 MB) och ett stort tredjepartsberoende. Bortvalt. |
| 3 | Native Swift (SpriteKit/Metal) | Lägst belastning, men temana måste skrivas om, iterationen blir långsam och arbetet svårt att parallellisera. Bortvalt. |

**Beslut:** väg 1. Senare blir det ett tunt Swift-skal (WKWebView) runt samma webbapp i stället för Electron.

## 7. Arkitektur

```
~/.claude/ (läses, skrivs aldrig)
   │  fs.watch (debounce 150 ms) + polling 1 s
   ▼
server (Node 22, TS, inga runtime-deps)
   Source-gränssnitt ─ ClaudeCodeSource (v1) ─ [CodexSource senare]
   → Snapshot { at, agents: Agent[] }
   → HTTP på 127.0.0.1:4317 (PORT via env)
        GET /               statiska filer (byggd frontend)
        GET /api/snapshot   senaste Snapshot (JSON)
        GET /api/health     { build, polledAt }: bygg-id (mtime i sekunder för dist/server/main.js) och när senaste pollen blev klar
        GET /events         SSE: event "snapshot" vid varje ändring och vid anslutning (när hubben är redo),
                            plus event "alive" var 5:e s med {"polledAt":<ms>}
   ▼
web (Vite, TS, Canvas 2D)
   Store (senaste snapshot + härledda övergångar)
   → Scene (agenter + räknare + grupper per projekt + övergångar: in/ut/lägesbyte med tidsstämplar)
   → Layout-hjälpare (gemensamma, testade)
   → Theme.update/render
   → Loop (rAF, 30 fps-tak, paus vid visibilitychange, DPR ≤ 2)
```

Föreslagen katalogstruktur (detaljerna avgör byggaren):

```
src/shared/model.ts                Agent, AgentState, Snapshot, SubAgent
src/server/sources/source.ts       interface Source
src/server/sources/claude/         sessions.ts, jobs.ts, transcript.ts, subagents.ts, derive.ts, index.ts
src/server/http.ts, main.ts
src/web/main.ts, store.ts, scene.ts, loop.ts, simulator.ts, hud.ts
src/web/layout/                    viewport.ts, bands.ts, grid.ts, ring.ts, labels.ts, color.ts
src/web/themes/theme.ts            Theme-gränssnitt + register
src/web/themes/{deepsea,terminal,constellation,reef}/
test/fixtures/claude-home/         fejkad ~/.claude-struktur
scripts/shots.mjs                  screenshots via installerad Chrome (headless)
```

### 7.1 Datamodell (`src/shared/model.ts`)

```ts
type AgentState = 'working' | 'waiting' | 'idle';

interface Agent {
  id: string;                 // sessionId
  source: 'claude-code';      // senare: 'codex'
  name: string;               // sessionsnamn; annars custom-title/ai-title; annars projekt
  project: string;            // se projektregel nedan
  cwd: string;
  kind: 'interactive' | 'background';
  state: AgentState;
  activity?: { tool: string; target?: string; at: number }; // senaste verktygsanrop
  waitingFor?: string;        // vad den väntar på (kort text), satt när state === 'waiting'
  waitingSince?: number;      // när väntandet började (ms), satt när state === 'waiting'
  parked: boolean;            // waiting i mer än 8 h → lugnt "parkerat" utseende (se 7.3)
  hasProcess: boolean;        // false för bakgrundsjobb som väntar utan levande process
  subagents: { id: string; description: string; active: boolean }[];
  startedAt: number;
  lastActivityAt: number;
}
interface Snapshot { at: number; agents: Agent[] }
```

Inga Claude-specifika fält utanför källmodulen, så att Codex-källan kan fylla samma form.

**Projektregel:** ta `cwd` och ta bort ett eventuellt suffix `/.claude/worktrees/<namn>`. Basnamnet av det som
återstår är projektet. Exempel: `~/work/nordic-shop-api/.claude/worktrees/x` → `nordic-shop-api`.

### 7.2 Datakällor i `~/.claude` (verifierat 2026-12-02, Claude Code 2.1.331)

| Källa | Innehåll som används |
|---|---|
| `sessions/<pid>.json` | En fil per körande Claude Code-process: `pid`, `sessionId`, `cwd`, `kind` (`interactive`/`bg`), `entrypoint` (`cli`/`claude-desktop`), `name`, `status` (`busy`/`idle`), `jobId`, `spare`, `updatedAt`, `statusUpdatedAt`. Filerna `*.key` bredvid **läses aldrig**. |
| `jobs/<jobId>/state.json` | Bakgrundsjobb, och **en egen primär källa**: ett jobb kan vänta på Johan utan att ha någon process. Används: `tempo` (`active`/`blocked`, det mest aktuella), `state` (`working`/`blocked`/`done`, som kan släpa efter, t.ex. `blocked` medan processen jobbar), `needs` (färdig text om vad det väntar på), `needsAsk.text`, `name`, `cwd`, `sessionId`, `updatedAt`. `detail` används **inte** som väntetext, eftersom den kan innehålla Johans eget svar. `jobs/pins.json` listar jobb som Johan har fäst. |
| `projects/<slug>/<sessionId>.jsonl` | Transkript, en JSON-rad per händelse. Används: senaste `assistant`-rad med `tool_use` (namn och input), matchande `tool_result` i `user`-rader, `custom-title`/`ai-title`/`agent-name` för namn och `system`/`turn_duration` för avslutad tur. Läses **inkrementellt från svansen** (offset per fil, högst ~256 KB vid första läsningen, och halva rader hanteras). |
| `projects/<slug>/<sessionId>/subagents/agent-*.meta.json` (+ `.jsonl`) | Sub-agenter: `description`, `agentType`, `finished`. Aktiv om `finished !== true` och `.jsonl` har ändrats de senaste 2 minuterna. |

Filtrering och sammanslagning:
- Ignorera sessionsfiler med `spare: true` eller vars `pid` inte lever (`process.kill(pid, 0)`).
- Ignorera sessionsfiler med `parkedJobId`. Det är terminalen kvar efter att sessionen skickats till bakgrunden,
  och jobbet representerar den. Annars skulle den visas som en dubblett som "jobbar" i evighet.
- Bakgrundsjobb slås ihop med sin sessionsfil via `jobId`. Ett jobb utan levande process är fortfarande en agent
  om det väntar på Johan (se 7.3). Ett jobb som är `done` och saknar process visas inte.

**Namn**, i prioritetsordning: sessionens `name` när `nameSource` är `user` eller `peer`, sedan `custom-title`,
`ai-title`, `name` från jobbet, det härledda sessionsnamnet (`nameSource: derived`) och sist projektet.

### 7.3 Regler för läge (`derive.ts`, tabelltestade)

| Typ | Indata | → state | waitingFor |
|---|---|---|---|
| bakgrund | `tempo: active` (oavsett `state`) | `working` | – |
| bakgrund | `tempo: blocked` eller `state: blocked` | `waiting` | `needs` ‖ `needsAsk.text` ‖ "Väntar på dig" |
| bakgrund | `state: done`, process lever | `idle` | – |
| interaktiv | `busy`, ingen väntande fråga | `working` | – |
| interaktiv | väntande `AskUserQuestion` (tool_use utan tool_result) | `waiting` | frågans text |
| interaktiv | väntande behörighetsfråga (se nedan) | `waiting` | "Vill köra: <verktyg> <mål>" |
| interaktiv | `idle` och sista assistent-texten slutar med `?` | `waiting` | sista meningen (kortad) |
| interaktiv | `idle` i övrigt | `idle` | – |

**Färskt eller parkerat (Johans beslut):** allt som väntar visas. Om `now - waitingSince` är **8 h eller mer** sätts
`parked: true`. Då visas agenten dämpat, i bärnsten utan puls, i en lugn del av bilden, och den drar inte blicken till sig.
Under 8 h får den full bärnsten med puls. Gränsen går att ändra med en konfiguration. `waitingSince` tas från
jobbets `updatedAt` när det började vänta eller från tidsstämpeln på transkriptets sista rad. Regeln gäller både
bakgrundsjobb och interaktiva sessioner. HUD:en räknar färska och parkerade var för sig, till exempel "1 väntar på dig · 5 parkerade".

**Behörighetsfråga:** det är inte verifierat hur en väntande behörighetsfråga syns i `sessions/*.json` och transkriptet.
**Första datakällsuppgiften är en spike** som tar reda på det med en riktig session och dokumenterar fynden i
`docs/notes/claude-data.md`. Om det inte finns någon explicit signal **visas ingen behörighetsfråga** i v1.
Heuristiken (`status: busy`, en `tool_use` utan `tool_result` i minst 6 s) skulle slå till på varje långt
bygge eller testkörning och ge falsk bärnsten, och det bryter mot anti-målet om att inte stressa. Den byggs
bara bakom en flagga som är avstängd som standard. Det finns inget tredje "kanske väntar"-utseende. Johan
kör dessutom auto-läge, så riktiga behörighetsfrågor är sällsynta.

**Aktivitet:** `activity.tool` är verktygsnamnet. `activity.target` är en kort, mänsklig sammanfattning av input:
filnamn (basnamn) för Read/Edit/Write, kommandot (första 60 tecknen) för Bash, mönstret för Grep/Glob, frågan för
WebSearch och beskrivningen för Task/Agent.

### 7.4 Transport

- Hela snapshots skickas vid varje ändring. Med ≤ 30 agenter är de små, och klienten räknar själv ut övergångarna.
- Klienten återansluter automatiskt. När servern är nere visar temat senaste läget dämpat med en diskret "offline"-markering.

## 8. Frontend och teman

### 8.1 Tema-gränssnitt

```ts
interface Theme {
  id: 'deepsea' | 'terminal' | 'constellation' | 'reef';
  name: string;
  init(env: ThemeEnv): void;                   // allokera partiklar, offscreen-canvas m.m.
  resize(view: Viewport): void;                // W, H, dpr, orientation, skala s = min(W,H)/360
  update(scene: Scene, dt: number): void;      // mål-positioner, easing, övergångar
  render(g: CanvasRenderingContext2D, scene: Scene, t: number): void;
  dispose(): void;
}
```

### 8.2 Gemensamt för alla teman

- **Färg:** projektets nyans kommer från en stabil hash av projektnamnet och undviker alltid bärnstensbandet (25–55°).
  Bärnsten (`hsl(38 100% 62%)`) används bara för `waiting`.
- **Parkerade** (väntat ≥ 8 h): dämpad bärnsten utan puls, i temats lugna zon. I Djuphavet vilar de på botten med
  svag gul glöd, i Terminalen ligger de i en `PARKED`-lista, i Konstellationen i utkanten och i Revet på hyllan.
- **Övergångar:** en ny agent tonas in, en agent som försvinner tonas ut och lägesbyten glider (easing). Inget får hoppa.
- **HUD:** antal agenter per läge visas alltid, i temats stil.
- **Etiketter:** namn alltid. Uppgiften visas när det får plats. Vid `waiting` visas alltid `waitingFor`.
  En gemensam etikettplacerare flyttar undan krockar och kortar text som inte får plats.
- **Tom skärm (0 agenter):** temats miljö lever vidare lugnt, med en diskret text: "Inga agenter igång".
- **Välja tema:** `?theme=deepsea|terminal|constellation|reef`, tangenterna `1`–`4` och `T` för att bläddra. Valet sparas
  i `localStorage` **med skärmens storlek som nyckel** (`screen.width×screen.height`), så att varje skärm minns sitt
  tema även om flera fönster är öppna samtidigt. URL-parametern går före. Normalfallet är ett fönster, men flera
  samtidiga fönster ska fungera. Prestandabudgeten gäller per fönster.
- **Simulator:** `?sim=N` (eller tangenten `S`) ersätter servern med N låtsasagenter som byter läge var tredje sekund.
  Den används för utveckling, screenshots och manuellt test, och ska vara deterministisk med seed.
- **Prestanda:** 30 fps-tak (`?fps=60` går att välja), paus vid `visibilitychange` och DPR högst 2. Tunga bakgrundslager
  (gradienter, regn, partiklar) får ritas i en offscreen-canvas med lägre upplösning.

### 8.3 Temana (referens: `docs/superpowers/mockups/koncept-v2.html`, öppna med `#n=24&s=dell` m.fl.)

1. **Djuphavet** (byggs först, enklast). Självlysande maneter i ett djuphav med ljusstrimmor, partiklar och en bottensiluett.
   De placeras i lägesband: väntar högst upp (bärnsten, ringar), jobbar i mitten (pulserar, simmar) och klara vid botten
   (dämpade, driver långsamt). Färgen visar projektet. Sub-agenter är små fiskar som cirklar runt sin manet.
2. **Terminalen** (favoriten). Grön fosfor, digitalt regn, scanlines, vinjett och en sparsam glitch. Agenterna är noder
   runt en `localhost`-hub. Ledningar och paket animeras för de som jobbar, och sub-agenter är små grenar. De som väntar
   blinkar `AWAITING INPUT` i bärnsten. Livloggen med verktygsanrop ligger till höger på liggande skärm och nederst på
   stående. HUD: `[N RUNNING] [N AWAITING INPUT] [N IDLE]`.
3. **Konstellationen.** Ett solsystem per projekt i ett rutnät som anpassar sig efter formatet. Planeterna har
   kometsvansar när de jobbar. De som väntar står stilla med en bärnstensring och de klara är grå och långsamma.
   Sub-agenter är månar.
4. **Revet.** Djuphavets värld med Konstellationens ordning. Varje projekt är en anemon på en klipphylla. De som
   jobbar svävar ovanför, de som väntar stiger högst upp i sin kolumn och de klara vilar på hyllan. Tunna trådar
   binder agenterna till sin anemon.

## 9. Köra appen

- `npm start` startar servern på `http://127.0.0.1:4317` med den byggda frontenden.
- `npm run open -- --theme=terminal` öppnar ett Chrome-fönster i app-läge
  (`open -na "Google Chrome" --args --app=<url>`). Därefter flyttas fönstret till rätt skärm och sätts i helskärm (⌃⌘F).
- `npm run dev` kör Vite och servern med omladdning.

## 10. Testning

- **Enhetstester (Vitest):**
  - parsning av datakällorna mot fixtures, bl.a. död pid, spare, worktree-cwd, saknad jobbfil och trasig JSON-rad
  - lägesreglerna som tabelltester
  - svansläsaren: offset, halva rader och trunkerade/roterade filer
  - SSE-formatet
  - layout-hjälparna: allt inom vyn och inga etikettkrockar över en tolerans för de tre vyerna × 0/1/5/12/24/30 agenter
  - färghashen: aldrig bärnsten och stabil
  - simulatorns determinism
- **Röktest per tema:** rendera 120 bilder med 0/5/30 agenter i de tre vyerna mot en stub-kontext för Canvas 2D.
  Inga undantag och inga `NaN`-koordinater.
- **Visuell kontroll:** `npm run shots` tar screenshots av varje tema × 3 vyer × {5, 24} agenter via simulatorn,
  med installerad Chrome headless (inget Puppeteer), och sparar dem i `shots/` (gitignorerat) för granskning.

## 11. Definition of done (v1)

- [ ] `npm test`, `npm run typecheck` och `npm run build` är gröna.
- [ ] Servern läser riktiga `~/.claude` utan att skriva (inga skriv-API:er i serverkoden) och lyssnar bara på 127.0.0.1.
      Inga utgående anslutningar (kontrolleras med `lsof -i -P`).
- [ ] Alla fyra temana visar både riktig data och simulatorn i de tre vyerna med 0, 5 och 24 agenter utan krockande
      etiketter och utan att något hamnar utanför skärmen.
- [ ] "Väntar på dig" visas i bärnsten med vad agenten väntar på, inom 2 s efter att det inträffat.
- [ ] Lägesbyten, nya och försvunna agenter animeras utan hopp.
- [ ] Riktvärde: Chromes renderprocess ligger på ≤ 15 % av en kärna i 30 fps i helskärm på Studio Display 5K.
      Om det överskrids justerar vi temat.
- [ ] Pixel Agents är borttaget som sista steg: dess hooks tas bort ur `~/.claude/settings.json` (backup först) och
      `~/.pixel-agents` raderas. Görs först efter Johans OK vid det tillfället.

## 12. Manuell testplan

1. `npm start` och `npm run open`. Lägg fönstret i helskärm på Dell-skärmen (stående) med Djuphavet.
   Dagens levande sessioner syns med rätt namn och projekt.
2. Starta en ny `claude` i en annan mapp. Den tonas in inom 2 s. Ge den en uppgift, så syns den som "jobbar"
   med aktuellt verktyg.
3. *(Bara om spiken hittade en explicit signal för behörighetsfrågor.)* Låt den be om behörighet för ett kommando.
   Den blir bärnstensgul och visar vad den vill köra. Godkänn, så går den tillbaka till "jobbar".
4. Låt den ställa en fråga (AskUserQuestion). Den blir bärnstensgul med frågan.
5. Låt den starta två sub-agenter. Följeslagarna dyker upp och försvinner när de är klara.
6. Avsluta sessionen. Den tonas ut.
7. Ett bakgrundsjobb som väntar på dig visar `needs`-texten, även om processen är borta. Jobb som väntat mer än 8 h
   syns som parkerade (dämpade, utan puls). Idag (2026-12-02) borde det vara 1 färskt (*NS – sitemap*) och 5 parkerade.
8. Byt tema med 1–4 på alla tre skärmarna (flytta fönstret). Kontrollera layouten liggande och stående.
9. Kör `?sim=30` på varje skärm i 10 minuter. Inga krockar eller element utanför skärmen, mjuk rörelse, CPU enligt riktvärdet.
10. Stoppa servern, så visas offline-läget. Starta igen, så återansluter appen själv.
11. `lsof -i -P | grep node` visar bara lyssning på 127.0.0.1 och inga utgående anslutningar.

## 13. Lämnat åt byggaren

Exakt utseende inom varje temakoncept, med mockupen som riktning och inte som pixelfacit. Animationstuning,
trösklar i heuristikerna (dokumenteras i koden), filstruktur i detalj, interna namn och Vite-konfiguration.

## 14. Beslut

**Johans beslut:** väg 1 (lokal webbapp) med Swift-skalet senare. Alla fyra temana byggs, Djuphavet först.
Bara Claude Code i v1, med Codex förberett. Väntande agenter är färska under 8 h och parkerade därefter.

**Mina beslut, att granska:**
- Interaktiva sessioner som är `idle` räknas som **klara**. De blir "väntar på dig" bara om de har en öppen fråga
  (AskUserQuestion), en verifierad behörighetsfråga eller om sista meddelandet slutar med `?`.
- Behörighetsfrågor visas bara om spiken hittar en explicit signal. Heuristiken är avstängd som standard och det finns
  inget "kanske"-läge.
- För bakgrundsjobb går `tempo` före `state`, och `detail` används aldrig som väntetext.
- Terminaler med `parkedJobId` döljs, eftersom jobbet representerar dem. Jobb som är `done` utan process döljs.
- Levande men gamla sessioner som är klara visas dämpade. De döljs inte.
- Temavalet sparas per skärmstorlek, så att flera fönster samtidigt fungerar.
- Hela snapshots i stället för diffar över SSE. Fast port 4317. 30 fps-tak. Inga ljud.
