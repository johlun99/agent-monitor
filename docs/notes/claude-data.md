# Claude Code-data i `~/.claude` (spike 2026-12-02, Claude Code 2.1.331)

Undersökt strikt läsande: inga skrivningar under `~/.claude` och inga `*.key`-filer öppnade eller listade
in i innehåll. Fältnamn och värdemängder kommer från riktiga filer och från den installerade binären
(`/opt/homebrew/Caskroom/claude-code/2.1.331/claude`, sökt efter strängar). Inget innehåll från
transkript eller jobbtexter återges här.

## (a) `sessions/<pid>.json` och behörighetsfrågor

Fält som finns i dag: `pid`, `sessionId`, `cwd`, `startedAt` (ms), `kind` (`interactive` | `bg`),
`entrypoint` (`cli` | `claude-desktop`), `name`, `nameSource` (`user` | `peer` | `derived`), `jobId`
(bara `bg`), `parkedJobId`, `status`, `updatedAt` (ms), `statusUpdatedAt` (ms), samt `spare` för
reservprocesser.

**`status` kan vara `busy`, `idle`, `waiting` eller `shell`.** Binären räknar ut läget så här
(förenklat):

```js
function e2(h){ let E = rcn(h);
  if (E !== undefined) return { status: "waiting", waitingFor: E };
  return { status: h.isLoading || h.delegatedActive ? "busy" : "idle", waitingFor: undefined } }
function rcn(h){
  if (h.queuedElicitation) return "input needed";
  if (h.topDialogWaitingFor !== undefined) return h.topDialogWaitingFor;
  if (h.pendingWorkerRequest) return "worker request";
  if (h.pendingSandboxRequest) return "sandbox request";
  if (h.isShowingLocalJSXCommand && ...) return "dialog open"; }
// topDialogWaitingFor = registry[dialog.kind]?.waitingFor ?? "permission prompt"
```

och skriver `{status, waitingFor}` till sessionsfilen vid varje ändring (`idle` blir `shell` i
skalläget). Dialoger som inte står i registret, alltså verktygens behörighetsdialog, ger
`waitingFor: "permission prompt"`. Andra värden i registret: `"input needed"`, `"dialog open"`
(lokala dialoger som Johan själv öppnat, t.ex. `/config`), `"sandbox request"`, `"worker request"`
och `"goal proposal"`.

I transkriptet finns ingen väntande signal. `permissionDecision` (`decision`, `source`, `reasonType`,
…) och `toolDenialKind` skrivs på `user`-raden med `tool_result`, alltså **efter** beslutet.
Ingen av de fyra sessionerna väntade under spiken, så `waiting` är verifierat i binären men inte
observerat i en fil. Johan kör auto-läge (`permissionDecision.reasonType: classifier` dominerar),
så riktiga behörighetsfrågor är sällsynta.

Regel i `derive.ts`:
- `status: "waiting"` och `waitingFor: "permission prompt"` → `waiting`, text
  `"Vill köra: <verktyg> <mål>"` från den väntande `tool_use` (annars `"Väntar på behörighet"`).
- `status: "waiting"` med annat `waitingFor` än `"dialog open"` → `waiting`, `"Väntar på dig"`.
- `waitingFor: "dialog open"` räknas inte som väntan (Johan sitter redan i dialogen) och `shell`
  räknas som `idle`.
- Väntande `AskUserQuestion` i transkriptet går före och visar frågan.
- Heuristiken (`busy` + `tool_use` utan `tool_result` i ≥ 6 s) finns kvar bakom
  `permissionHeuristic`, avstängd som standard.

## (b) Jobb: `jobs/<id>/state.json` och `timeline.jsonl`

`state.json` (läses aldrig efter `detail` som väntetext, eftersom `detail` kan innehålla Johans svar):
- `state`: `working` | `blocked` | `done` (binären har även `failed` och `stopped`, båda med `tempo: idle`).
- `tempo`: `active` | `blocked` | `idle`. Fräschare än `state`; `tempo: active` med `state: blocked`
  förekommer. `tempo: idle` sätts när en tur tar slut utan att blockera och för avslutade jobb.
- `needs` (sträng, färdig mening om vad jobbet väntar på, kan innehålla markdown),
  `needsAsk: {id, text}` (finns på vissa blockerade jobb), `suggestedReply`.
- `name` + `nameSource` (`user`), `sessionId`, `cwd`, `createdAt` och `updatedAt` som **ISO-strängar**.
- `worktreePath` (+ `worktreeBranch`) när jobbet körs i en worktree. Då ligger transkriptet under
  worktree-sökvägens slug, inte under `cwd` (verifierat på ett jobb). Källan använder därför
  `worktreePath ?? cwd` som jobbets cwd. När jobbet är klart kan `worktreePath` försvinna ur state.json
  (jobb 8b023120: bara `cwd`/`originCwd` = startkatalogen kvar) medan processen lever kvar i worktreen. Finns
  en levande session vinner därför `session.cwd`; hittas transkriptet ändå inte söks `projects/*/<sessionId>.jsonl`
  en gång per session.
- `updatedAt` kan flyttas utan att jobbet börjat vänta på nytt (t.ex. 2026-11-27 05:54 för ett jobb vars
  sista tidslinjerad är 2026-11-26 01:53).

`timeline.jsonl`: en rad per tillståndsbyte, `{at (ISO), state, detail, text}`. `state` är
`working` | `blocked` | `done`. Flera `blocked`-rader i följd är vanligt (varje tur som slutar med en
fråga ger en ny rad). Raden `detail` är samma korta text som `state.json`:s `detail` och kan innehålla
Johans svar. Den jämförs därför bara, och visas aldrig. Filen kan vara > 500 KB och läses inkrementellt
från svansen (första gången de sista 256 KB).

**`waitingSince` för jobb (controllerns beslut):** väntan räknas från när den *aktuella frågan* ställdes.
Det är den tidigaste raden i den avslutande följden `blocked`-rader vars väntetext (`detail`, annars
`text`, normaliserad med `cleanText`) är oförändrad. En ny eller ändrad fråga startar om klockan, och
upprepade rader med samma text gör det inte. Om fönstret saknar användbara rader används `updatedAt`.

`jobs/pins.json` är en lista med jobb-id:n. Den används inte i v1.

En bakgrundssession (`kind: bg`) har `jobId`. Jobb med `state: blocked` kan sakna process helt
(ingen `sessions/<pid>.json`) och ska ändå visas.

## (c) `parkedJobId` och slug-regeln

`parkedJobId` står på den interaktiva sessionsfil som blir kvar när sessionen skickats till bakgrunden.
Jobbet har en egen `bg`-session med samma `jobId`. Den parkerade filen döljs (dess `status` kan stå på
`busy` för evigt).

Slug: `cwd.replace(/[^a-zA-Z0-9]/g, '-')`. Alla 51 kataloger i `projects/` matchar `[-A-Za-z0-9]+`, och
alla sessioners och jobbs `cwd` ger en befintlig katalog med regeln. Exempel:
`/Users/x/work/shop-api/.claude/worktrees/c` → `-Users-x-work-shop-api--claude-worktrees-c`.

## Transkript `projects/<slug>/<sessionId>.jsonl`

Radtyper (de 25 senaste transkripten): `assistant`, `user`, `attachment`, `system`
(`turn_duration`, `stop_hook_summary`, `away_summary`, `compact_boundary`, …), `custom-title`
(`customTitle`), `ai-title` (`aiTitle`), `agent-name` (`agentName`), `last-prompt`, `permission-mode`,
`queue-operation`, m.fl. Titelrader saknar `timestamp`; den sista av varje typ gäller. `agent-name`
är samma som ett användar- eller peer-givet sessionsnamn och rankas direkt efter `custom-title`.

`tool_use`: `{type, id, name, input, caller}` i `assistant.message.content`. `tool_result`:
`{type, tool_use_id, content}` i `user.message.content`. `AskUserQuestion.input.questions[0].question`
är frågetexten. Sub-agenter startas med verktyget `Agent` (nyare) eller `Task` (äldre).

## Sub-agenter `projects/<slug>/<sessionId>/subagents/agent-<id>.meta.json` + `.jsonl`

Meta-fält: `agentType`, `description`, `finished` (saknas på äldre filer), `toolUseId`, `spawnDepth`,
`model`, … En sessionskatalog kan ha hundratals avslutade sub-agenter. Källan tar bara med sub-agenter
vars `.jsonl` ändrats de senaste 2 min (`active` = `finished !== true`), så att avslutade tonas ut
och gamla inte listas.

## Beslut i källan (utöver specen, godkända av controllern)

- `waitingFor: "dialog open"` räknas inte som väntan. Det är en lokal dialog som Johan själv har öppnat
  (t.ex. `/config`), och han sitter redan vid terminalen.
- Ett jobb med `tempo: active` men utan levande process visas inte: det varken jobbar eller väntar.
- Jobbtillstånden `failed` och `stopped` hanteras som `done`: `idle` med process, annars dolda.
- `agent-name` rankas direkt efter `custom-title` i namnordningen. Den speglar ett namn som en
  användare eller peer har gett.
- Sub-agenter listas bara om deras `.jsonl` ändrats de senaste 2 min. Avslutade men nyss ändrade får
  `active: false` och tonas ut; äldre listas inte alls.
- MCP-verktyg visas som `<Server> · <verktyg>`: `mcp__claude_ai_Asana__get_task` → `Asana · get_task`
  (prefixet `claude_ai_` tas bort och `_` i servernamnet blir mellanslag).
- Svansläsaren ser första gången bara de sista 256 KB av ett transkript eller en tidslinje, så en mycket
  gammal titelrad eller frågestart kan missas. Accepterat.

## Läget i dag (räknat från filerna)

- 4 sessionsfiler, alla pid lever: 1 interaktiv (`claude-desktop`, namn från `user`), 1 interaktiv med
  `parkedJobId` (döljs), 2 `bg` med `jobId`.
- 8 jobb: 1 `tempo: active` (AI - Monitor, har process), 7 `blocked`. Av dem har 1 process.
- *NS - sitemap utan 200* fick en ny fråga i dag 07:33 UTC (ny `detail` jämfört med raden 2026-11-27),
  så den är färsk. Det stämmer med specens manuella testplan.

Utdrag ur `npx tsx scripts/dump-snapshot.ts --summary` (2026-12-02 10:58 UTC), stämmer mot filerna ovan:

```
waiting parked background  process=n subs=0 nordic-shop · Infra - parallel development waited 153.1 h
waiting parked background  process=n subs=0 nordic-shop · API migration waited 194.5 h
waiting        background  process=y subs=0 summer-site · Summer Site - cleanup waited 0.5 h
waiting parked background  process=n subs=0 status-board · Status dashboard waited 387.0 h
working        background  process=y subs=1 ai-monitor · AI - Monitor
waiting        background  process=n subs=0 nordic-shop · NS - sitemap utan 200 waited 3.4 h
waiting parked background  process=n subs=0 fitness-store · Fitness Store - Multiple customer orders waited 159.5 h
waiting parked background  process=n subs=0 fitness-store · Fitness Store - Verifieringslänkar waited 139.0 h
idle           interactive process=y subs=0 nordic-shop · Nordic Shop-projektet djupdyk och förbättringar
total 9 · working 1 · idle 1 · waiting 2 fresh + 5 parked
```

Den parkerade terminalen (`parkedJobId`) syns inte, och *Status dashboard* får projektet `status-board`
från `worktreePath`.

permissionSignal: sessions/<pid>.json `status: "waiting"` + `waitingFor: "permission prompt"` (övriga `waitingFor` utom `"dialog open"` = väntar på dig)
