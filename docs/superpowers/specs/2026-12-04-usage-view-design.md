# Usage-vy: design

Datum: 2026-12-04. Status: utkast för Johans godkännande.

Bygger på:
- **T11**, som redan är i master: fasta hinder i etikettplaceringen, `placeLabels(reqs, bounds, fixed)` i
  `src/web/layout/labels.ts`.
- **T15**, grenen `fix/server-self-recovery`. T15 måste vara mergad innan implementationen börjar, eftersom båda rör
  `store.ts` och SSE-flödet. T15:s vakthund startar om servern om ingen pollning i navet blivit klar på 30 s
  (`STALL_MS`), så inget usage-arbete får göra navets pollning långsam.

## Syfte

Johan vill se sin Claude-användning i samma vy som agenterna, alltså i monitorn som alltid står på en av skärmarna.
Vyn ska visa:
- hur mycket av det aktuella **5 h-fönstret** och **veckogränsen** som är använt, med en prognos för om han slår i taket
  före nollställningen;
- **hur snabbt tokens går åt**, och **vilka agenter** som förbrukar dem just nu.

Den ska vara lika rolig att titta på som resten av monitorn och gå att dölja med en tangent.

## Mål, icke-mål och anti-mål

**Mål**
- I **Terminalen** finns en usage-panel i loggens spalt, design B i mockupen
  (`.superpowers/brainstorm/…/usage-hybrid.html`):
  - SESSION-mätare med nollställningstid och prognos;
  - WEEK-mätare med en markör för jämn takt;
  - en graf över tokens per minut för de senaste 5 h, staplad per projekt;
  - raden "just nu" med de agenter som förbrukar mest.
- I **Terminalen** finns också **token-paket**, från design C. Små fyrkanter i agentens färg rör sig längs linjen från
  agentnoden in till *localhost*, tätare ju fler tokens per minut. **De visas alltid**, oberoende av panelen.
  Etiketterna på arbetande agenter visar takten, till exempel `5.1k/min`.
- **`U` visar och döljer panelen** i Terminalen. Valet sparas. När panelen är dold får loggen hela höjden.
- Allt fungerar på de tre skärmarna:
  - Studio Display 2560×1440 @2 och MacBook 1728×1117 @2: panelen ligger under loggen i högerspalten.
  - Dell 1440×2560 @1, porträtt: panelen ligger i nedre delen av loggpanelen, i full bredd.
- Simulatorn (`?sim=N`, `S`) visar påhittad usage, så att skärmdumpar och tester fungerar utan riktiga data.

**Icke-mål (nu)**
- Usage i Djuphavet, Konstellationen och Revet. De designas senare utifrån lärdomarna från Terminalen. `U` gör ingenting
  i dem tills vidare.
- Kostnad i kronor eller dollar, uppdelning per modell, historik längre än 5 h i grafen.
- Att automatiskt skriva i `~/.claude/settings.json`.

**Anti-mål. Det här vore ett misslyckande även om det fungerar:**
- att usage använder bärnsten, som fortfarande är reserverad för "väntar på dig" (varningar i usage är **röda**,
  `hsl(352 100% 64%)`);
- att statusradsskriptet någonsin får Claude Codes statusrad att krascha, bli långsam eller visa fel;
- utgående nätverksanrop, eller att läsa inloggningstoken eller nyckelringen;
- att monitorns CPU-riktvärde spricker (renderprocessen högst 15 % av en kärna på 5K) eller att serverns pollning blir
  långsam, vilket T15:s vakthund skulle tolka som ett häng.

## Begränsningar
- Inga utgående anrop. Servern binder bara 127.0.0.1. Inga nya beroenden (Node stdlib, TypeScript, Vite och Vitest
  som i dag).
- Monitorn skriver aldrig under `~/.claude`. Statusradsskriptet skriver bara i
  `~/Library/Application Support/ai-monitor/usage/`.
- Repot är **publikt**: inga riktiga arbets-, kund- eller projektnamn i kod, fixturer, tester eller dokumentation.
- Användartexter på svenska, kodkommentarer på engelska.
- Node 22 för servern. Statusradsskriptet körs av Claude Code och ska därför fungera även på Node 18, som är
  standardversionen i nvm. Kommandot som installeras använder ändå den absoluta sökvägen till Node 22.

## Byggsätt (vägda alternativ)
1. **Statusraden och transkripten. Valt.**
   - Gränserna i procent kommer från Claude Codes statusrad, som skickar `rate_limits` till sitt kommando på stdin.
   - Tokens per agent kommer från transkripten, ur fältet `message.usage` på varje assistentsvar.
   - Det ger både mätarna och prognosen, och paketen per agent.
   - Kostnad: ett eget statusradsskript som Johan lägger in i `settings.json` med en rad, och en ny token-summerare i
     servern.
2. **Bara statusraden.** Enklare, men grafen blir grov, eftersom procenten bara ändras i hela steg. Det finns ingen
   uppdelning per agent, och därmed inga paket. Valdes bort när hybriden valdes.
3. **Bara transkripten.** Ger inga gränser i procent, så det uppfyller inte önskemålet. Valdes bort.

Ett nätverksanrop till samma API som `/usage` valdes bort. Det skulle kräva att monitorn läser inloggningstoken, API:et
är internt och kan ändras, och det bryter principen om inga utgående anrop.

**Vald presentation:** en hybrid av mockupens B (panelen) och C (paketen). Johan valde den 2026-12-04.

## Så fungerar det

### 1. Statusradsskript: `scripts/statusline.mjs`
- Läser JSON från stdin, alltså det Claude Code skickar till `statusLine.command`. Förväntade fält:
  - `rate_limits.five_hour.used_percentage` och `rate_limits.five_hour.resets_at` (epoch-sekunder);
  - `rate_limits.seven_day` med samma fält.

  Att fälten finns för Johans konto är belagt: Pixel Agents sparade `usedPercentage` 22 respektive 2 och `resetsAt` i
  epoch-sekunder för ett 5 h- och ett 7-dygnsfönster. Pixel Agents läste dem som `used_percentage` och `resets_at` per
  fönster ur `rate_limits`.

  **Planens första uppgift är att fånga och bekräfta.** Skriptet installeras med en tillfällig debugflagga som sparar
  nycklarna, men inga värden från stdin, i `usage/stdin-keys.json`. Johan lägger in statusraden, controllern läser
  filen, och fältnamnen och fixturen för tester låses utifrån den. Saknas `rate_limits` visar panelen bara grafen och
  "Ingen usage-data än", och paketen fungerar ändå.
- Johan har i dag ingen statusrad (Pixel Agents togs bort 2026-12-03), så skriptet ersätter inget. Installationen
  varnar om det redan finns en `statusLine` och skriver då inte ut något utdrag som skulle ersätta den.
- Skriver `usage/latest.json` atomiskt (temporär fil och rename):
  `{ at, fiveHour: { pct, resetsAt }, sevenDay: { pct, resetsAt } }`.
- Lägger till en rad i `usage/samples.jsonl` **bara när en procentsats ändras**. Rader äldre än 8 dygn rensas
  ibland.
- Skriver ut en kort statusrad: `⏱ 64 % ↻1h12m · v 18 %`. Saknas data skrivs en tom rad.
- Skriptet avslutar alltid med 0 och tar under cirka 100 ms. Fel sväljs, så att Claude Codes statusrad aldrig går
  sönder.
- Läser aldrig och skriver aldrig under `~/.claude`.
- `npm run statusline` skriver ut exakt det `settings.json`-utdrag Johan lägger in, med absoluta sökvägar till Node 22
  och skriptet, och en färdig `!`-rad att klistra in.

### 2. Servern: `usage`-källa
- **Gränser:**
  - Servern läser `latest.json` och `samples.jsonl` när filernas mtime ändras. Kontrollen är billig och görs vid
    varje pollning.
  - En miljövariabel `AI_MONITOR_DATA_DIR` ersätter katalogen i tester.
  - Om `resetsAt` har passerat visas fönstret som 0 % ("nollställd") tills nya data kommer.
  - "Uppdaterad HH:MM" visas alltid. Är datan äldre än 1 h dämpas mätarna, och ingen prognos visas.
  - "Ingen usage-data än" visas bara när `latest.json` saknas.
  - Flera sessioner skriver samma fil. Den som skriver sist vinner, vilket är rätt, eftersom procenten gäller hela
    kontot.
- **Prognos (session):**
  - Lutningen i %/h räknas med linjär regression över mätningarna i det aktuella 5 h-fönstret under den senaste
    timmen. Det krävs minst 2 mätningar som spänner minst 10 min.
  - Ur lutningen räknas tiden till 100 %. Inträffar den före `resetsAt` är det en varning: röd text och ett rött
    streckat spökfält på mätaren.
  - Finns för lite data visas ingen prognos.
- **Jämn takt (vecka):** markören står vid den andel av 7-dygnsfönstret som har passerat.
- **Tokens:**
  - För varje assistentsvar i transkripten, både huvudsessionen och dess subagenter, räknas
    `input_tokens + output_tokens + cache_creation_input_tokens`.
  - **Cache-läsningar räknas inte**, eftersom de är 10–100 gånger fler och skulle dominera grafen.
  - Tokens läggs i hinkar per minut efter svarets tidsstämpel, och 5 h sparas.
  - **Dubbletter:** ett API-svar kan stå på flera JSONL-rader med samma `message.id` och samma `usage`. Varje
    `message.id` räknas därför bara en gång.
  - Rader med `isSidechain` i förälderns fil hoppas över, eftersom subagenterna har egna filer under
    `<session>/subagents/`.
  - Subagenternas tokens räknas till föräldern.
  - **Projekt:** varje rads `cwd` körs genom befintliga `projectName`, så worktrees slås ihop med sitt basrepo precis
    som agenterna. Rader utan `cwd` räknas till "övriga".
  - **Avslutade sessioner** från de senaste 5 h räknas i grafen per projekt, men inte i "just nu" eller paketen. De
    gäller bara levande agenter.
- **Per agent:** `tokensPerMin` är medelvärdet över de senaste 2 min, avrundat till närmaste 100.
- **Graf:** 60 hinkar à 5 min, staplade per projekt. De 4 största projekten visas med namn, resten som "övriga".
- **"Just nu":** de agenter som har högst `tokensPerMin`.
- **Prestanda:** token-summeringen får inte göra hubbens pollning långsam, eftersom T15:s vakthund larmar efter 30 s.
  - Den körs i en **egen loop**, inte inuti navets pollning. Navet tar bara med det senast beräknade resultatet.
  - Den läser inkrementellt, bara nya bytes per fil.
  - Vid start läses bara filer som ändrats de senaste 5 h, bakifrån tills tidsstämplarna är äldre än 5 h.
  - Arbetet per pollning har ett tidsbudgettak.
- **Uppdateringstakt:** usage-fälten räknas om högst var 5:e sekund, så att SSE inte skickar en ny snapshot varje
  sekund.

### 3. Datamodell (tillägg)
- `Agent.tokensPerMin?: number`.
- `Snapshot.usage?`:
  - `limits?`: `{ session, week }` (`pct`, `resetsAt`), `updatedAt` och `projection?` (`ratePerHour`, `hitsAt`,
    `beforeReset`), plus `week.evenPacePct`;
  - `burn`: `bucketMs` samt `buckets` per projekt och `nowPerMin`;
  - `top`.

  Den exakta formen bestäms i planen.

### 4. Webben: Terminalen
- **Panelen** följer mockupen:
  - rubrik `$ claude usage --watch` och "uppdaterad HH:MM";
  - mätarna;
  - rader för nollställning och prognos;
  - grafen TOKENS/MIN, senaste 5 h;
  - raden "just nu".

  Färgerna är fosforgrönt och rött för varningar, och projektfärgerna används i grafen. Panelen följer temats
  typografi, och skalan ges av `viewport`.
- **Utan data från statusraden** visar panelen "Ingen usage-data än". Dessutom visas en rad om att statusraden kan
  läggas till med `npm run statusline`. Grafen och paketen fungerar ändå, eftersom de bara behöver transkripten.
- **Paketen:**
  - Bara arbetande agenter med `tokensPerMin > 0` skickar paket. Agenter som väntar eller är inaktiva skickar inga.
  - Takten skalas logaritmiskt mot `tokensPerMin`.
  - Paketen har agentens nodfärg.
  - Taket är 8 paket per linje och 150 totalt.
  - Paketen tonas in och ut när takten ändras. När en agent börjar vänta eller blir inaktiv slutar nya paket skapas,
    och de som redan är på väg flyger klart.
- **Etiketter:** arbetande agenter med takt visar `N.Nk/min` till höger om namnet. Taktens placering ingår i
  etikettens storlek, så att etikettplaceringen, med T11:s fasta hinder, tar hänsyn till den.
- **`U`:**
  - Tangenten följer samma tangenthantering som 1–4, T och S, och upprepade tangenttryck ignoreras.
  - Valet sparas i `localStorage` som `ai-monitor.usagePanel`, med panelen synlig som standard.
  - Panelen och loggen tonas mjukt mellan lägena.
- **Simulatorn** genererar påhittade gränser, mätningar och `tokensPerMin` per agent.

## Det Johan har bestämt
- Hybriden: panelen B och paketen C, i Terminalen först.
- Byggsätt 1: statusraden och transkripten. Inga nätverksanrop.
- `U` visar och döljer bara panelen. Paketen syns alltid.
- De andra temana designas senare utifrån lärdomarna från Terminalen.

## Mina egna val, som Johan kan ändra
- Tokens räknas som input, output och cache-skrivningar, men inte cache-läsningar.
- Takten per agent är medelvärdet över 2 min. Grafen har 60 hinkar à 5 min.
- Prognosen bygger på regression över den senaste timmens mätningar, inom det aktuella fönstret.
- Statusradens text är `⏱ 64 % ↻1h12m · v 18 %`.
- Rött för varningar. Under 70 % fosforgrönt, 70–90 % vitt och över 90 % rött.
- Panelen är synlig som standard.
- Dubbletter tas bort via `message.id`. Sidokedjerader i förälderns fil hoppas över.
- Projektet räknas fram ur radens `cwd` med `projectName`. Avslutade sessioner räknas i grafen men inte i "just nu".
- Statusradsdata äldre än 1 h dämpas. Den som skriver sist vinner.
- Token-summeringen körs i en egen loop, utanför navets pollning.
- Planen börjar med att fånga och bekräfta `rate_limits` hos Johan.

## Kvar till byggaren
- Exakta pixelmått, sprite för paketen och utjämningskurvor.
- Filstruktur för server- och webbmodulerna, så länge den följer befintliga mönster (källor under
  `src/server/sources/`, teman under `src/web/themes/terminal/`).
- Hur tidsbudgeten per pollning implementeras.
- Testupplägg (TDD). E2e för statusradsskriptet med ett fångat, anonymiserat exempel på stdin.
