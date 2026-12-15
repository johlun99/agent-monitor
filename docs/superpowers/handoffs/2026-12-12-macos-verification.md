# Överlämning: verifiera `feat/linux-omarchy` på macOS

**Till:** agenten på Johans Mac. **Från:** sessionen som byggde Linux-stödet på Omarchy, 2026-12-12.
**Syfte:** bevisa att macOS fungerar exakt som förut. Det är punkt 4–7 i "Definition of done" i
`docs/superpowers/plans/2026-12-11-linux-omarchy.md` och ett krav innan grenen mergas till `master`.

## Bakgrund (kort)
- Grenen lägger till Linux-stöd (systemd, `.desktop`, XDG-sökvägar, Chromium) i samma repo. Spec:
  `docs/superpowers/specs/2026-12-11-linux-omarchy-design.md`.
- macOS-grenen ska vara oförändrad. Det skyddas av `test/scripts/darwin-golden.test.ts` och dess snapshot
  `test/scripts/__snapshots__/darwin-golden.test.ts.snap`. Snapshoten låser:
  - launchern, serverskriptet, LaunchAgent-plisten och Info.plist;
  - sökvägarna;
  - Chrome-kommandot.
- **Testat på Linux:** 889 tester passerade, och de 15 macOS-testerna var skipped. `npm run e2e-linux` passerade två
  gånger i rad. **Inget har körts på en Mac än.** Det är ditt jobb.
- **Ändrat som rör macOS-koden:**
  - Funktioner fick en `platform`-parameter med `process.platform` som standardvärde. På macOS ger den dagens
    värden.
  - `install-app.mjs`, `uninstall-app.mjs` och `stop.mjs` fick en Linux-gren. macOS-koden flyttades in i `else`
    utan andra ändringar (`git diff -w` visar bara tillagda rader).
  - `open.mjs` startar fortfarande Chrome med `open -na "Google Chrome" --args …`, utan `detached`.
  - `recovery.ts`: launchd-grenen är oförändrad. `AI_MONITOR_SYSTEMD_UNIT` läses bara på Linux. Utan etikett (bara
    vid `npm start` för hand) loggar macOS därför samma rad som på `master`:
    `watchdog: AI_MONITOR_LAUNCHD_LABEL är inte satt, kan inte be launchd starta om. Avslutar (status 1).`
  - `vite.config.ts` har `testTimeout: 20_000`.
  - Vissa tester i `test/scripts/app-bundle.test.ts` körs nu bara på macOS (`it.runIf(onMac)` eller
    `if (!onMac) return;`). **På Macen ska de köras och passera.**

## Regler för dig
- **Verifiera, ändra inte.** Rör ingen kod och inga tester.
- Uppdatera **aldrig** snapshoten: ingen `-u`/`--update`. En diff där betyder att macOS har ändrats. Rapportera den.
- Om något fallerar ska du rapportera felet: kommandot, de relevanta raderna (högst ~20) och vilken fil eller
  vilket test det gäller. Föreslå gärna en orsak. Fixa bara om Johan ber om det, och committa aldrig utan att fråga.
- Ingen push, ingen merge och ingen PR. Johan gör det.
- Följ Johans globala regler: visuell rapportering, ingen rå utdata från kommandon som passerar och inga
  `Co-Authored-By`-rader.

## Steg

### 0. Förberedelse
```bash
cd <checkouten av agent-monitor på Macen>
git fetch origin
git status                      # ren arbetskatalog? annars: fråga Johan innan du gör något
git switch feat/linux-omarchy && git pull --ff-only
nvm use 22 && node --version    # v22.x
npm ci
```
Förväntat: grenens senaste commit är `docs: add a handoff for the macos verification` eller senare. Saknas grenen på
origin har Johan inte pushat än. Stoppa då och säg det.

### 1. Snapshoten är orörd (DoD 4)
```bash
git log --oneline 6f58ab0..HEAD -- test/scripts/__snapshots__   # förväntat: ingen rad
CI=1 npx vitest run test/scripts/darwin-golden.test.ts          # CI=1: Vitest skriver inga nya snapshots
```
Förväntat: inga commits efter `6f58ab0` och alla golden-tester PASS. Ett snapshotfel här är det allvarligaste
fyndet. Rapportera diffen ordagrant.

### 2. Hela sviten på macOS (DoD 5)
```bash
CI=1 npm test
npm run typecheck
```
Förväntat:
- 0 fallerade.
- Testerna som var skipped på Linux körs här, alltså `plutil`, `launchctl`, launchern och
  `install-app`/`uninstall-app` i `app-bundle.test.ts`.
- Det som är skipped på macOS ska bara vara Linux-tester (`it.runIf(onLinux)`) i `linux-app.test.ts`.
- Kontrollera att `app-bundle.test.ts` inte har några skipped tester.

### 3. Riktiga kontroller mot launchd (DoD 6)
De använder testetiketter, temp-kataloger och en ledig port, så den riktiga appen rörs inte. Kör dem en i taget:
```bash
npm run e2e-app -- preloaded
npm run e2e-app -- fallback
npm run e2e-watchdog
```
Förväntat: varje skript avslutar med status 0 och sin PASS-rad. Efteråt:
- `launchctl list | grep ai-monitor.test` ger ingen träff;
- inga `local.ai-monitor.test-*.plist` finns kvar i `~/Library/LaunchAgents`.

### 4. Den riktiga appen (DoD 7)
Det här ersätter Johans installerade `AI Monitor.app` med grenens version. Gör det bara om steg 1–3 är gröna.
```bash
npm run build
npm run install-app
```
Be sedan Johan att göra följande (du kan inte klicka i Docken):
1. Starta AI Monitor från Docken. Chrome-fönstret ska öppnas och visa agenterna.
2. Stäng fönstret och starta igen. Servern ska återanvändas, utan rad om omstart i
   `~/Library/Logs/ai-monitor/server.log`.
3. `npm run stop`, och starta sedan från Docken igen. Det ska fungera.
4. Öppna usage-panelen med `U`. Den ska visa data som förut, eftersom statusraden fortfarande skriver till
   `~/Library/Application Support/ai-monitor/usage/`.

Du kan själv kontrollera:
- att `~/Library/LaunchAgents/local.ai-monitor.server.plist` finns och innehåller `AI_MONITOR_LAUNCHD_LABEL`;
- att inga Linux-filer har skapats på Macen: varken `~/.local/share/ai-monitor` eller `~/.config/systemd`.

## Rapportera
Avsluta med en tabell till Johan:

| Steg | Kontroll | Resultat |
|---|---|---|
| 1 | snapshot orörd + golden-tester | ✅/❌ |
| 2 | `npm test` (antal passed/skipped) + typecheck | ✅/❌ |
| 3 | `e2e-app preloaded`, `e2e-app fallback`, `e2e-watchdog` | ✅/❌ per skript |
| 4 | installation + Johans fyra manuella kontroller | ✅/❌ |

Är allt grönt säger du till Johan att macOS-punkterna i Definition of done är uppfyllda och att grenen kan mergas
(av Johan). Är något rött, beskriv felet enligt reglerna ovan och vänta på Johan.
