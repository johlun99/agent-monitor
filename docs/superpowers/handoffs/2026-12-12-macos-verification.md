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
- **Efter granskningsrunda 1 (2026-12-15):** steg 1–3 kördes på Macen och var gröna. Fixarna lade till tester
  och gjorde fem Mac-tester synligt skipped på Linux. De förväntade antalen nedan gäller grenen efter fixarna. På
  Linux väntas 894 passed och 20 skipped, men det har inte körts där än.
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
  - Vissa tester i `test/scripts/app-bundle.test.ts` körs nu bara på macOS: `it.runIf(onMac)` (17 st.), eller
    `skip(!onMac, …)` mitt i testet när första delen går att köra överallt (3 st.). **På Macen ska de köras och
    passera.**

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
**Historiken är omskriven (2026-12-15).** Alla commits fick nya hashar när författarnamnet byttes. Innehållet är
detsamma. Den gamla och den nya historiken har ingen gemensam commit, så en klon med den gamla historiken kan inte
göra `git pull`. Slå aldrig ihop dem: ingen merge, ingen rebase och ingen `--allow-unrelated-histories`. Då kommer
det gamla namnet tillbaka.

```bash
cd <checkouten av agent-monitor på Macen>
git fetch origin
git status                      # ren arbetskatalog? annars: fråga Johan innan du gör något
git merge-base --is-ancestor 216f838 origin/feat/linux-omarchy && echo "origin: ny historik"
git switch feat/linux-omarchy
git merge-base --is-ancestor 216f838 HEAD && echo "lokalt: ny historik"
```
- **Raden "origin: ny historik" saknas:** origin har den gamla historiken, eller saknar grenen. Johan har alltså inte
  pushat än. Stoppa och säg det.
- **Raden "lokalt: ny historik" saknas:** klonen har den gamla historiken.
  - Kör `git log --oneline a09dcdb..HEAD`. `a09dcdb` var origins gamla huvud.
  - Är listan tom, byt till den nya historiken med `git reset --hard origin/feat/linux-omarchy`. Gör samma sak för
    `master`: `git switch master && git reset --hard origin/master && git switch feat/linux-omarchy`.
  - Visar listan commits, så finns de bara i den här klonen. Stoppa och fråga Johan.

Fortsätt sedan:
```bash
git pull --ff-only
nvm use 22 && node --version    # v22.x
npm ci
```
Förväntat: grenens senaste commit är `docs: add a handoff for the macos verification` eller senare.

### 1. Snapshoten är orörd (DoD 4)
```bash
git log --oneline 216f838..HEAD -- test/scripts/__snapshots__   # förväntat: ingen rad
git diff 216f838..HEAD -- test/scripts/darwin-golden.test.ts     # läs: bara de väntade ändringarna nedan
CI=1 npx vitest run test/scripts/darwin-golden.test.ts          # CI=1: Vitest skriver inga nya snapshots
```
Förväntat:
- Inga commits efter `216f838` rör snapshotkatalogen.
- Golden-testfilen har bara de här ändringarna sedan `216f838`:
  - anropen fick `platform: 'darwin'` eller `'darwin'` som argument;
  - importen av `src/server/config` slutar på `.js` i stället för `.ts`;
  - openCommand-testet jämför bara de fyra fält som fanns i den ursprungliga snapshoten (`command`, `args`, `url`,
    `profileDir`), eftersom resultatet har fått fältet `detached`;
  - ett nytt block, `darwin golden values with env set`, med 5 tester och bokstavliga värden från masters kod.

  Allt annat, till exempel en borttagen eller försvagad `expect`, ska rapporteras.
- Alla 15 golden-tester PASS.

Ett snapshotfel här är det allvarligaste fyndet. Rapportera diffen ordagrant.

### 2. Hela sviten på macOS (DoD 5)
```bash
CI=1 npm test
CI=1 npx vitest run test/scripts/app-bundle.test.ts
npm run typecheck
```
Förväntat (räknat på Macen 2026-12-15):
- 58 testfiler, **906 passed, 8 skipped och 0 fallerade**. Färre passed betyder att Mac-tester har försvunnit eller
  hoppas över. Rapportera det.
- `app-bundle.test.ts`: **67 passed och 0 skipped**, samma 67 tester som på `master`. Här körs testerna som är
  skipped på Linux: `plutil`, `launchctl`, launchern och `install-app`/`uninstall-app`.
- De 8 som är skipped ska alla vara Linux-tester i `linux-app.test.ts`.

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
npm run smoke                                   # förväntat: "smoke: 5 pages ok"
npm run shots -- --theme=terminal --skip-build  # förväntat: 6 skärmbilder i shots/
npm run install-app
```
`smoke` och `shots` hittar Chrome via `chromeBinary` i `scripts/platform.mjs`, som är ny på grenen. De startar en
egen server på en ledig port och rör inte den riktiga appen.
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
| 4 | `smoke`, `shots`, installation + Johans fyra manuella kontroller | ✅/❌ |

Är allt grönt säger du till Johan att macOS-punkterna i Definition of done är uppfyllda och att grenen kan mergas
(av Johan). Är något rött, beskriv felet enligt reglerna ovan och vänta på Johan.
