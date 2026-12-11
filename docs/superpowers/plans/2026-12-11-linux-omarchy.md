# Linux (Omarchy): genomförandeplan

> **För agenter:** OBLIGATORISK SKILL: superpowers:subagent-driven-development (rekommenderat) eller
> superpowers:executing-plans. Stegen använder kryssrutor (`- [ ]`).

**Mål:** Samma repo och samma `npm run`-kommandon fungerar på Omarchy (systemd, `.desktop`, Chromium, XDG-sökvägar),
utan att något ändras på macOS.

**Arkitektur:**
- `process.platform` väljer variant vid körning.
- Rena funktioner tar `platform` som parameter, med `process.platform` som standardvärde, så att båda varianterna kan
  testas på vilken maskin som helst.
- Linux-förpackningen ligger i en egen modul, `scripts/linux-app.mjs`. macOS-koden i `app-bundle.mjs` rörs bara i
  ett avseende: `findNodeBlock` och `serverWrapperScript` får tillval vars standardvärden ger exakt dagens text.

**Teknik:** Node 22 (stdlib), TypeScript, Vitest 5, bash, systemd-användarenheter och freedesktop `.desktop`.

**Spec:** `docs/superpowers/specs/2026-12-11-linux-omarchy-design.md`.

**Bas:** `master` (3969f3e). Gren: `feat/linux-omarchy`.

**Köra tester på Omarchy:** `mise exec node@22` lägger inte Node 22 först på PATH, eftersom Omarchys command-wrappers
står före. Använd därför:
`PATH="$(mise where node@22)/bin:$PATH" npx vitest run …`. I planen skrivs det som `T=…` (se nedan).

```bash
T() { PATH="$(mise where node@22)/bin:$PATH" npx vitest run "$@"; }   # på macOS: nvm use 22 && npx vitest run
```

## Globala krav
- **macOS får inte ändras.** Snapshot-filen från Task 1
  (`test/scripts/__snapshots__/darwin-golden.test.ts.snap`) uppdateras **aldrig** med `-u`.
  - En diff där betyder att macOS-beteendet har ändrats: stoppa och fråga.
  - När en senare task ger en funktion parametern `platform` ändras anropen i `darwin-golden.test.ts` till att skicka
    `'darwin'` uttryckligen. Snapshoten ändras inte.
- Befintliga tester tas inte bort och deras påståenden ändras inte.
  - Tillåtet: gate:a ett test med `it.runIf(onMac)` när det kräver `plutil`, `launchctl` eller BSD-`stat`.
  - Tillåtet: skicka `platform: 'darwin'` eller `'darwin'` uttryckligen där ett test förutsätter macOS-sökvägar.
- `onMac = process.platform === 'darwin'` och `onLinux = process.platform === 'linux'`. Skriv dem en gång per
  testfil, högst upp.
- Inga nya beroenden, varken npm-paket eller systemverktyg. Linux förutsätter bara bash, coreutils, curl,
  systemd (`systemctl --user`) och `notify-send`, som finns på Omarchy.
- Monitorn skriver **aldrig** under `~/.claude`. Tester läser aldrig riktiga `~/.claude`, `~/.config/systemd` eller
  `~/.local`. De använder temp-kataloger och fixturer.
- `scripts/platform.mjs` importeras av `statusline.mjs` och måste därför fungera på Node 18: inga Node 22-API:er och
  ingen `import.meta.dirname`.
- Användartexter (fel i launchern, notiser, `.desktop`-kommentaren) skrivs på svenska. Utskrifter från CLI-skripten
  och kodkommentarer skrivs på engelska, som i dag.
- Repot är publikt: inga riktiga namn eller sökvägar. Använd `/home/x` och `/Users/x` i tester.
- Commits följer Conventional Commits, är små och får inga `Co-Authored-By`- eller "Generated with"-rader.
  Johan godkänner varje commit. Ingen push.

## Granskningsfokus
1. **Repo- eller hemsökväg med mellanslag, `%`, `"`, `$`, `\` eller å** i enheten, `.desktop`-filen eller launchern.
   Förväntat: tjänsten och genvägen startar ändå. *Test i Task 5:* bygg alla tre med repot
   `/home/x/my "repo" 100% $HOME\å`. Kör `bash -n` på launchern. Kontrollera `ExecStart` och `Exec` med
   avkodningsfunktionerna i testet. På Linux körs dessutom `systemd-analyze verify --user` om det finns.
2. **`XDG_*` som är tomma eller relativa.** Förväntat: de ignoreras och standardvärdet används. *Test i Task 2.*
3. **Node 22 finns bara via mise**, och den inbakade sökvägen försvann vid en mise-uppgradering. Förväntat:
   serverskriptet och launchern hittar Node via `mise where node@22`. *Test i Task 5,* med en fejkad `mise` på PATH.
4. **Ingen Chromium-baserad webbläsare installerad.** Förväntat: `npm run open` avslutar med status 1 och ett fel som
   nämner `AI_MONITOR_BROWSER`. Launchern visar felet med `notify-send`. *Test i Task 3 och Task 5.*
5. **En `ai-monitor.desktop` eller enhetsfil som inte är vår** finns redan. Förväntat: den skrivs aldrig över och tas
   aldrig bort. *Test i Task 6.*

---

### Task 1: Grön baslinje på Linux och lås fast macOS-utdata

**Filer:**
- Ändra:
  - `vite.config.ts` (lägg till `testTimeout: 20_000` i `test`)
  - `test/scripts/app-bundle.test.ts` (gate:a macOS-tester)
- Skapa:
  - `test/scripts/darwin-golden.test.ts`
  - `test/scripts/__snapshots__/darwin-golden.test.ts.snap` (genereras)

**Gränssnitt:** inga nya.

- [ ] **Steg 1:** `T`. Förväntat: 22 fallerar, varav 17 i `app-bundle.test.ts` och 5 temarök-tester.
- [ ] **Steg 2: Höj tidsgränsen.** Lägg till `testTimeout: 20_000` i `vite.config.ts`, i `test`. `T test/web/themes`.
  Förväntat: PASS.
- [ ] **Steg 3: Gate:a de 17.** Gäller testerna i `describe('LaunchAgent plist')` och
  `describe('installBundle and uninstallBundle')` som fallerar i steg 1.
  - Kör testet ett installerat launcherskript, `launchctl` eller `npm run install-app`: byt `it(` mot
    `it.runIf(onMac)(`.
  - Är det bara `plutil`-delen som kräver macOS: lägg `if (!onMac) return;` före den, som `Info.plist`-testerna redan
    gör.
  - Ändra inga påståenden.
- [ ] **Steg 4:** `T test/scripts/app-bundle.test.ts`. Förväntat: 0 fallerar. På Linux visas de gate:ade testerna som
  skipped.
- [ ] **Steg 5: Golden-tester** i `test/scripts/darwin-golden.test.ts`. Varje test anropar en funktion med fasta
  macOS-indata och gör `expect(...).toMatchSnapshot()`:
  - `launcherScript` med `LAUNCHER_OPTS` (kopiera värdena från `app-bundle.test.ts`);
  - `serverWrapperScript({ repoDir: '/Users/x/my repo', nodePath: NODE })`;
  - `launchAgentPlist` med och utan `claudeHome`;
  - `infoPlist({ version: '1.2.3' })`;
  - `statePaths({ env: {}, home: '/Users/x' })`;
  - `defaultProfileDir('/Users/x')`;
  - `openCommand({ argv: ['--theme=reef', '--sim=5'], env: {}, home: '/Users/x', cwd: '/Users/x/r' })`;
  - `dataDir({}, '/Users/x')`, både från `scripts/statusline.mjs` och från `src/server/config.ts`.
- [ ] **Steg 6:** `T test/scripts/darwin-golden.test.ts`. Förväntat: snapshoten skrivs. Kör en gång till. Förväntat:
  PASS och oförändrad `.snap`. Kontrollera sedan att snapshoten innehåller `stat -f %m`, `launchctl kickstart` och
  `/Users/x/Library/Application Support/ai-monitor/usage`.
- [ ] **Steg 7:** `T`. Förväntat: allt passerar.
- [ ] **Steg 8:** `git commit -m "test: run green on linux and pin the macos output with snapshots"`.

### Task 2: Sökvägar per plattform

**Filer:**
- Skapa:
  - `scripts/platform.mjs`
  - `scripts/platform.d.mts`
  - `test/scripts/platform.test.ts`
- Ändra:
  - `scripts/app-state.mjs` (`statePaths`) och `.d.mts`
  - `scripts/open-args.mjs` (`defaultProfileDir`) och `.d.mts`
  - `scripts/statusline.mjs` (`dataDir`) och `.d.mts`
  - `scripts/statusline-setup.mjs` (`backupDir`)
  - `src/server/config.ts` (`dataDir`)
  - `test/server/config.test.ts`, `test/scripts/statusline.test.ts`, `test/scripts/open.test.ts`,
    `test/scripts/app-bundle.test.ts` och `test/scripts/darwin-golden.test.ts` (skicka `'darwin'` uttryckligen)

**Gränssnitt (produceras):**
- `appPaths({ platform, env, home }): AppPaths` i `scripts/platform.mjs`, där
  `AppPaths = { dataDir, usageDir, profileDir, backupDir, binDir, stateDir, logFile, pidFile }`, alla absoluta.
  - **`platform !== 'linux'`:** dagens värden.
    - `dataDir = stateDir = <home>/Library/Application Support/ai-monitor`
    - `usageDir`, `profileDir` (`chrome-profile`) och `backupDir` ligger under `dataDir`.
    - `binDir = <dataDir>/bin`, som inte används på macOS.
    - `logFile = <home>/Library/Logs/ai-monitor/server.log` och `pidFile = <stateDir>/server.pid`.
  - **`'linux'`:**
    - `dataDir = <XDG_DATA_HOME>/ai-monitor`, med `usageDir`, `profileDir`, `backupDir` och `binDir` under den.
    - `stateDir = <XDG_STATE_HOME>/ai-monitor`, `logFile = <stateDir>/server.log` och
      `pidFile = <stateDir>/server.pid`.
  - Överskrivningar: `AI_MONITOR_DATA_DIR` ersätter `usageDir`. `AI_MONITOR_STATE_DIR` ersätter `stateDir`, `logFile`
    och `pidFile`, som i dag.
- `xdgDir(env, name: 'XDG_DATA_HOME' | 'XDG_STATE_HOME' | 'XDG_CONFIG_HOME', home): string`. Ger värdet om det är
  absolut. Annars ges `<home>/.local/share`, `<home>/.local/state` eller `<home>/.config`.
- `statePaths({ env, home, platform? })`, `defaultProfileDir(home, platform?)`, `dataDir(env, home, platform?)` i
  statusline och `dataDir(env, home, platform: NodeJS.Platform = process.platform)` i servern. Alla delegerar till,
  eller speglar, `appPaths`. `platform?` har `process.platform` som standardvärde.
- Servern kan inte importera `scripts/`. `config.ts` duplicerar därför XDG-regeln, med samma kommentar som i dag
  ("Same rule as scripts/statusline.mjs").

- [ ] **Steg 1: Fallerande tester** i `test/scripts/platform.test.ts`.
  - `appPaths({ platform: 'darwin', env: {}, home: '/Users/x' })` ger exakt dagens sökvägar, alla sju.
  - `appPaths({ platform: 'linux', env: {}, home: '/home/x' })` ger `/home/x/.local/share/ai-monitor/usage` och
    `/home/x/.local/state/ai-monitor/server.log`.
  - Med `XDG_DATA_HOME: '/d'` och `XDG_STATE_HOME: '/s'` blir det `/d/ai-monitor/usage` och
    `/s/ai-monitor/server.log`.
  - `XDG_DATA_HOME` som `''` eller `'rel/dir'` ger standardvärdet (granskningsfokus 2).
  - `AI_MONITOR_STATE_DIR: '/t'` ger `logFile` `/t/server.log` på båda plattformarna.
  - **Korskontroll:** för båda plattformarna och env-varianterna ovan är
    `dataDir` i statusline = `dataDir` i servern = `appPaths(...).usageDir`.
  - **`~/.claude`-skyddet:** `dataDir` för linux med `AI_MONITOR_DATA_DIR: '/home/x/.claude/u'` kastar, i båda
    implementationerna.
- [ ] **Steg 2:** `T test/scripts/platform.test.ts`. Förväntat: FAIL, modulen saknas.
- [ ] **Steg 3: Implementera** `platform.mjs` och `.d.mts`. Låt sedan `statePaths`, `defaultProfileDir`, `dataDir` i
  statusline och `backupDir` i `statusline-setup` använda `appPaths`. Lägg till `platform` i `config.ts`.
- [ ] **Steg 4: Uppdatera befintliga tester.** Gäller de tester som förutsätter `/Users/x/Library/…` och nu får
  Linux-svar på Linux. Skicka `'darwin'` eller `platform: 'darwin'` uttryckligen, både i dem och i
  `darwin-golden.test.ts`. `open.test.ts` får sin `platform` i Task 3. Här ändras bara `defaultProfileDir`-anropet
  om ett sådant finns.
- [ ] **Steg 5:** `T`. Förväntat: allt passerar och `darwin-golden` är oförändrad.
- [ ] **Steg 6:** `git commit -m "feat: resolve data, state and profile paths per platform (xdg on linux)"`.

### Task 3: Webbläsaren på Linux

**Filer:**
- Ändra:
  - `scripts/platform.mjs` och `.d.mts` (`findBrowser`, `realWhich`, `chromeBinary`)
  - `scripts/open-args.mjs` och `.d.mts`
  - `scripts/open.mjs`
  - `scripts/shots.mjs` och `scripts/smoke-browser.mjs` (ersätt `const CHROME`)
  - `test/scripts/open.test.ts` och `test/scripts/platform.test.ts`

**Gränssnitt:**
- Konsumeras: `appPaths` och `defaultProfileDir(home, platform)` från Task 2.
- Produceras:
  - `BROWSERS = ['chromium', 'google-chrome-stable', 'google-chrome', 'brave']`.
  - `findBrowser({ env, which }): string | undefined`.
    - Är `env.AI_MONITOR_BROWSER` satt används den, via `which` om den inte är absolut.
    - Annars ges den första i `BROWSERS` som `which` hittar.
  - `realWhich(name): string | undefined` söker i `process.env.PATH` med `accessSync(…, X_OK)`.
  - `chromeBinary({ platform, env, which }): string`.
    - `'darwin'` ger dagens `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`.
    - `'linux'` ger `findBrowser`, och kastar `no Chromium-based browser found (tried chromium, google-chrome-stable,
      google-chrome, brave); set AI_MONITOR_BROWSER` när ingen hittas.
  - `openCommand({ argv, env, home, cwd, platform?, which? })` returnerar nu även `detached: boolean`.
    - På darwin: dagens `command`/`args` och `detached: false`.
    - På linux: `command` = `chromeBinary(...)`, `args` = de fem flaggorna från darwin-listan efter `--args`, i samma
      ordning, och `detached: true`.
- `open.mjs`: med `detached` startas processen med `spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref()`,
  annars som i dag. `AI_MONITOR_DRY_OPEN=1` skriver ut kommandot som i dag.

- [ ] **Steg 1: Fallerande tester.**
  - **I `open.test.ts`:** hjälparen `run` skickar `platform: 'darwin'`, och alla befintliga påståenden är oförändrade.
    Nya fall:
    - linux med `which` som bara känner `chromium` → `/usr/bin/chromium` ger `command` `/usr/bin/chromium`, `args`
      som börjar med `--user-data-dir=/home/x/.local/share/ai-monitor/chrome-profile` och innehåller
      `--app=http://127.0.0.1:4317/?theme=reef`, samt `detached: true`;
    - `AI_MONITOR_BROWSER: '/opt/b/brave'` vinner över PATH;
    - utan träff kastas ett fel som matchar `/AI_MONITOR_BROWSER/` (granskningsfokus 4);
    - profilen under `~/.claude` kastar även på linux.
  - **I `platform.test.ts`:**
    - `findBrowser` följer ordningen i `BROWSERS`;
    - `chromeBinary` för darwin ger Chrome-sökvägen utan att anropa `which`.
- [ ] **Steg 2:** `T test/scripts/open.test.ts test/scripts/platform.test.ts`. Förväntat: FAIL.
- [ ] **Steg 3: Implementera.**
  - I `shots.mjs` och `smoke-browser.mjs`: `const CHROME = chromeBinary({ platform: process.platform, env: process.env, which: realWhich })`.
  - `make-icon.mjs` rörs inte, eftersom det bara körs på macOS.
  - Uppdatera `darwin-golden.test.ts` till att skicka `platform: 'darwin'` till `openCommand`.
- [ ] **Steg 4:** `T`. Förväntat: allt passerar och `darwin-golden` är oförändrad.
- [ ] **Steg 5: Rökprov på Omarchy.**
  `PATH="$(mise where node@22)/bin:$PATH" npm run build && npm run smoke`. Förväntat: inga sidundantag.
- [ ] **Steg 6:** `git commit -m "feat: open the monitor in chromium on linux"`.

### Task 4: Vakthunden startar om via systemd

**Filer:**
- Ändra:
  - `src/server/recovery.ts`
  - `test/server/recovery.test.ts`

**Gränssnitt (produceras):**
- `createStallHandler` läser även `env.AI_MONITOR_SYSTEMD_UNIT`. Det sätts av enheten i Task 5.
  1. Ordningen efter `ready()`-kontrollen: först `AI_MONITOR_LAUNCHD_LABEL` (dagens kod, oförändrad), sedan
     `AI_MONITOR_SYSTEMD_UNIT`, sist ingen av dem.
  2. **Systemd-grenen:**
     `spawn('systemctl', ['--user', '--no-block', 'restart', unit], { timeout: 10_000, encoding: 'utf8' })`.
     - Vid fel loggas `watchdog: systemctl --user restart ${unit} misslyckades (${why}). Avslutar (status 1).` och
       processen avslutas med 1.
     - Vid lyckat anrop avslutas processen inte själv.
  3. **Ingen variabel satt:** raden blir
     `watchdog: varken AI_MONITOR_LAUNCHD_LABEL eller AI_MONITOR_SYSTEMD_UNIT är satt, kan inte be om omstart. Avslutar (status 1).`

- [ ] **Steg 1: Fallerande tester** i `recovery.test.ts`.
  - Med `{ AI_MONITOR_SYSTEMD_UNIT: 'local.ai-monitor.test-x.service' }` anropas `spawn` med
    `('systemctl', ['--user', '--no-block', 'restart', 'local.ai-monitor.test-x.service'], objectContaining({ timeout: 10_000 }))`,
    och `exit` anropas inte.
  - Är båda variablerna satta används `launchctl`, inte `systemctl`.
  - Ett misslyckat `systemctl` ger en sista rad som matchar `/Failed to restart|ETIMEDOUT/` och exit 1.
  - Utan `ready()` anropas `spawn` inte, även med en enhet satt.
  - Det befintliga testet "label is not set" ska fortsätta passera oförändrat.
- [ ] **Steg 2:** `T test/server/recovery.test.ts`. Förväntat: FAIL.
- [ ] **Steg 3: Implementera.** Uppdatera även dokumentationskommentaren för `createStallHandler`.
- [ ] **Steg 4:** `T`. Förväntat: allt passerar.
- [ ] **Steg 5:** `git commit -m "feat(server): ask systemd to restart a stalled server on linux"`.

### Task 5: Linux-förpackningen (rena byggare)

**Filer:**
- Skapa:
  - `scripts/linux-app.mjs`
  - `scripts/linux-app.d.mts`
  - `test/scripts/linux-app.test.ts`
- Ändra:
  - `scripts/app-bundle.mjs` (exportera `findNodeBlock`, lägg till tillval) och `.d.mts`

**Gränssnitt:**
- Konsumeras: `shellQuote`, `parseLabel`, `parsePort` (exportera den), `DEFAULT_LABEL` och `serverWrapperScript` från
  `app-bundle.mjs`.
- Ändras i `app-bundle.mjs`:
  - `findNodeBlock(missingCall, { mise = false } = {})`. Med `mise: true` läggs ett steg in mellan nvm och PATH:
    `command -v mise` följt av `"$(mise where node@22 2>/dev/null)/bin/node"`.
  - `serverWrapperScript({ repoDir, nodePath, mise = false, logFile })`. Med `logFile` läggs
    `mkdir -p "$(dirname LOG)"` och `exec >>LOG 2>&1` in direkt efter `set -euo pipefail`.
  - Utan tillvalen ska texten vara byte för byte dagens; `darwin-golden` bevisar det.
- Produceras från `linux-app.mjs`:
  - `DESKTOP_FILE = 'ai-monitor.desktop'` och `OWNER_MARK = 'X-AI-Monitor=1'`.
  - `unitName(label): string`, som ger `${parseLabel(label)}.service`.
  - `systemdQuote(s): string`, som omsluter med `"` och escapar `\` → `\\`, `"` → `\"` samt `%` → `%%`.
  - `desktopExecQuote(s): string`. Den omsluter med `"` och escapar `"`, `` ` ``, `$` och `\` med `\`. Därefter
    dubbleras varje `\` (strängnivån i `.desktop`), och `%` blir `%%`.
  - `systemdUnit({ label, wrapperPath, port, claudeHome? }): string`. Den har exakt dessa rader, i denna ordning:
    - `[Unit]`, `Description=AI Monitor server`, `X-AI-Monitor=1` och en kommentar om att filen genereras av
      `install-app`;
    - `[Service]`, `Type=simple` och `ExecStart=/bin/bash <systemdQuote(wrapperPath)>`;
    - en `Environment=`-rad per variabel, med citerat värde `"KEY=värde"`: `PORT`,
      `AI_MONITOR_SYSTEMD_UNIT=<unitName>` och `CLAUDE_HOME` (bara när den är satt).
    - Ingen `[Install]` och ingen `Restart=`.
  - `desktopEntry({ launcherPath, iconPath }): string` med dessa nycklar:
    - `[Desktop Entry]`, `Type=Application` och `Name=AI Monitor`;
    - `Comment=Visar Claude Code-agenter som körs`;
    - `Exec=/bin/bash <desktopExecQuote(launcherPath)>` och `Icon=<iconPath>`;
    - `Terminal=false`, `Categories=Development;` och `X-AI-Monitor=1`.
  - `linuxLauncherScript({ repoDir, nodePath, label, unitPath, port, logFile }): string`. Samma flöde och samma
    svenska feltexter som `launcherScript`, med följande skillnader:
    - `fail()` kör `notify-send -u critical "AI Monitor kunde inte starta" "$1"` (eller `|| true`) när det inte är
      torrkörning;
    - `findNodeBlock(…, { mise: true })`;
    - `BUILD_ID="$(stat -c %Y dist/server/main.js)"`;
    - omstart med `systemctl --user restart "$UNIT"`;
    - start:
      1. saknas `$UNIT_PATH` blir felet `Systemd-enheten $UNIT_PATH saknas – kör \`npm run install-app\` igen. Logg: $LOG_FILE`;
      2. är `systemctl --user show -p LoadState --value "$UNIT"` inte `loaded` körs `systemctl --user daemon-reload`,
         och det loggas;
      3. därefter `systemctl --user start "$UNIT"`.
    - Feltexten för omstart nämner `systemd ($UNIT)` där macOS säger `launchd ($LABEL)`.
    - Sista steget är inte `exec`. Det är
      `if ! OUT="$("$NODE" scripts/open.mjs 2>&1)"; then fail "$OUT"; fi; [[ -z "$OUT" ]] || echo "$OUT"`, så att ett
      fel från `open.mjs` (till exempel att ingen webbläsare finns) når `fail()` och därmed `notify-send`.
- Mac-launchern och Linux-launchern får vara två separata byggare. Att dela kod mellan dem skulle riskera
  macOS-texten.

- [ ] **Steg 1: Fallerande tester** i `test/scripts/linux-app.test.ts`, som körs på båda plattformarna om inget annat
  anges.
  - **`systemdUnit` med standardlabeln:**
    - innehåller `ExecStart=/bin/bash "/home/x/.local/share/ai-monitor/bin/ai-monitor-server"`,
      `Environment="PORT=4317"` och `Environment="AI_MONITOR_SYSTEMD_UNIT=local.ai-monitor.server.service"`;
    - saknar `[Install]` och `Restart=`;
    - har `CLAUDE_HOME` bara när den är satt.
  - **Granskningsfokus 1.** Konstiga tecken i wrapper-sökvägen ger ett `ExecStart` som avkodas tillbaka exakt. Testet
    har en egen avkodare för `%%`, `\"` och `\\`. `desktopEntry` med samma sökväg avkodas likadant.
    - `onLinux`, och om `systemd-analyze` finns: skriv enheten och wrappern till en temp-katalog och kör
      `systemd-analyze verify --user <fil>`. Förväntat: status 0.
  - **`linuxLauncherScript`:**
    - klarar `bash -n`;
    - innehåller `stat -c %Y`, `systemctl --user start`, `notify-send` och `mise where node@22`;
    - innehåller inte `launchctl`, `osascript` eller `stat -f`.
  - **Wrappern med `logFile`:** innehåller `exec >>` före `exec "$NODE"`.
  - **Golden:** `serverWrapperScript` utan tillval är fortfarande identisk med snapshoten. Det täcks av Task 1:s test,
    så kör bara det.
  - **`onLinux`, körning med fejkade verktyg.** Bygg vidare på hjälparna i `app-bundle.test.ts` (`fakeLaunchctlBin`,
    `listenHealthy` och `listenBroken`). Flytta dem till `test/support/launcherKit.ts` om båda filerna behöver dem;
    det är en ren flytt.
    1. En frisk server som rapporterar rätt bygge: inga `systemctl`-anrop, och `AI_MONITOR_DRY_OPEN=1` skriver ut
       webbläsarkommandot.
    2. `/` svarar aldrig: `systemctl --user restart <enhet>` anropas.
    3. Ingen server och ingen enhetsfil: status 1, och stderr innehåller `saknas`.
    4. Den inbakade Node-sökvägen saknas, men en fejkad `mise` ger Node 22: launchern fortsätter förbi Node-steget
       (granskningsfokus 3).
    5. Ingen webbläsare på PATH: status 1, och stderr innehåller `AI_MONITOR_BROWSER` (granskningsfokus 4).
- [ ] **Steg 2:** `T test/scripts/linux-app.test.ts`. Förväntat: FAIL.
- [ ] **Steg 3: Implementera.** Lägg till tillvalen i `app-bundle.mjs` och skriv `linux-app.mjs`.
- [ ] **Steg 4:** `T`. Förväntat: allt passerar och `darwin-golden` är oförändrad.
- [ ] **Steg 5:** `git commit -m "feat: build the systemd unit, desktop entry and launcher for linux"`.

### Task 6: Installera, stoppa och avinstallera på Linux

**Filer:**
- Ändra:
  - `scripts/linux-app.mjs` och `.d.mts`
  - `scripts/install-app.mjs`, `scripts/uninstall-app.mjs` och `scripts/stop.mjs` (en gren per plattform; macOS-grenen
    är dagens kod, oförändrad)
  - `test/scripts/linux-app.test.ts`

**Gränssnitt:**
- Konsumeras: allt från Task 5, `appPaths` och `xdgDir` (Task 2), samt `Exec` och `realExec` från `app-state.mjs`.
- Produceras:
  - **`unitState({ unit, exec })`:** `{ loaded: boolean; running: boolean; pid?: number }`.
    - Hämtas med `exec('systemctl', ['--user', 'show', '-p', 'LoadState', '-p', 'ActiveState', '-p', 'MainPID', unit])`,
      som ger `KEY=värde`-rader.
    - `loaded` = `LoadState=loaded`.
    - `running` = `ActiveState` är `active` eller `activating`.
    - `pid` = `MainPID`, om den är större än 0.
    - Status ≠ 0 ger `{ loaded: false, running: false }`.
  - **`planStopLinux({ unit, unload, exec })`:**
    - `action: 'not-loaded' | 'not-running' | 'stop' | 'unsupported'`;
    - `stop` har `command: ['systemctl', '--user', 'stop', unit]`;
    - `unload: true` ger `unsupported`, med meddelandet `--unload is macOS only: systemd reads the unit from its file; use npm run uninstall-app to remove it`.
  - **`installLinuxApp(o): Promise<string>`.** Returnerar sökvägen till `.desktop`-filen.
    - Indata: `{ repoDir, nodePath, nodeVersion = process.version, dataDir, unitDir, applicationsDir, label = DEFAULT_LABEL, port = 4317, logFile, claudeHome?, exec = realExec, log }`.
    - Kontrollera Node 22. Felet är
      `the app needs Node 22 but this is ${v}: run it with Node 22 first on PATH, e.g. PATH="$(mise where node@22)/bin:$PATH" npm run install-app`.
    - Generera all text innan något på disken ändras.
    - Skriv aldrig över en `.desktop`- eller enhetsfil som saknar `X-AI-Monitor=1` (kasta).
    - Kör tjänsten stoppas den först, och det loggas.
    - Skriv sedan dessa filer (`mkdir -p` först):
      - `<dataDir>/bin/ai-monitor-launch` (755);
      - `<dataDir>/bin/ai-monitor-server` (755), byggd med `{ mise: true, logFile }`;
      - `<dataDir>/icon.svg`, kopierad från `assets/icon.svg`;
      - `<unitDir>/<unitName>`;
      - `<applicationsDir>/ai-monitor.desktop`.
    - Kör `systemctl --user daemon-reload`. Om det misslyckas loggas det, men installationen fallerar inte, eftersom
      launchern laddar om själv.
  - **`uninstallLinuxApp(o)`.**
    - Indata: `{ dataDir, unitDir, applicationsDir, label, exec, log, logFile, profileDir }`.
    - Kontrollera ägarskapet först.
    - Stoppa tjänsten om den körs.
    - Ta bort enheten, `.desktop`-filen, `<dataDir>/bin` och `icon.svg`, och kör `daemon-reload`.
    - Logga vad som togs bort, och vilka loggar, profiler och vilken usage-data som behölls.
  - **Ingångsskripten på Linux:**
    - `--dest` och `--launch-agents-dir` byts mot `--data-dir`, `--unit-dir` och `--applications-dir`.
    - Standardvärdena är `appPaths(...).dataDir`, `<XDG_CONFIG_HOME>/systemd/user` och `<XDG_DATA_HOME>/applications`.
    - `--label`, `--port` och `--claude-home` fungerar som på macOS.
    - `stop.mjs` på Linux väntar inte i en loop, eftersom `systemctl stop` blockerar.

- [ ] **Steg 1: Fallerande tester** med en fejkad `exec` som spelar in anropen.
  - **`unitState`:**
    - `LoadState=not-found` ger `{ loaded: false, running: false }`;
    - `loaded/active/4242` ger `pid: 4242`.
  - **`planStopLinux`:** täck alla fyra `action`-fallen.
  - **`installLinuxApp` i temp-kataloger:**
    - skriver fem filer, där launchern och wrappern har läge 755;
    - anropen blir `[show …]` och sedan `[daemon-reload]`;
    - är tjänsten igång blir det `stop` före skrivningen.
  - **Ägarskapet (granskningsfokus 5):**
    - en befintlig `ai-monitor.desktop` utan markören gör att installationen kastar och att filen är kvar oförändrad;
    - samma sak för en främmande enhetsfil;
    - samma sak när avinstallationen stöter på en främmande fil.
  - **Ett misslyckat `daemon-reload`** loggas utan att kasta.
  - **`uninstallLinuxApp`:**
    - tar bort de fem filerna men behåller `logFile` och `profileDir`, och nämner båda i loggen;
    - fungerar när inget är installerat.
  - **Node 26:** installationen kastar med `mise where node@22` i meddelandet.
  - **`onLinux`, från början till slut:** `npm run install-app -- --data-dir=… --unit-dir=… --applications-dir=… --label=local.ai-monitor.test-unit --port=<ledig>`
    och sedan `uninstall-app` med samma flaggor.
    - `PATH` börjar med en fejkad `systemctl`, så att inget riktigt rörs.
    - Förväntat: status 0, och filerna skapas och tas sedan bort.
- [ ] **Steg 2:** `T test/scripts/linux-app.test.ts`. Förväntat: FAIL.
- [ ] **Steg 3: Implementera** funktionerna och plattformsgrenarna i ingångsskripten.
- [ ] **Steg 4:** `T`. Förväntat: allt passerar och `darwin-golden` är oförändrad.
- [ ] **Steg 5:** `git commit -m "feat: install, stop and uninstall the app with systemd on linux"`.

### Task 7: Riktig kontroll mot systemd, README och statusraden

**Filer:**
- Skapa: `scripts/e2e-linux.sh`
- Ändra:
  - `package.json` (skriptet `e2e-linux`)
  - `README.md`

**Gränssnitt:** konsumerar `install-app` och `uninstall-app` med Linux-flaggorna från Task 6.

- [ ] **Steg 1: `scripts/e2e-linux.sh`.** Mönstret följer `e2e-app.sh` och `e2e-watchdog.sh`. Skriptet ingår inte i
  `npm test`. Det avbryter med status 2 om det inte körs på Linux eller om `systemctl --user` inte svarar.
  1. Installera med `--unit-dir="$XDG_RUNTIME_DIR/systemd/user"`.
     - Det är en körtidskatalog som systemd söker i, så inget i `~/.config` rörs.
     - Resten installeras i temp-kataloger, med labeln `local.ai-monitor.e2e-$$`, en ledig port och
       `--claude-home` som pekar på en kopia av `test/fixtures/claude-home`.
     - Kontrollera med `systemctl --user show -p FragmentPath` att enheten kommer från körtidskatalogen.
  2. Kör launchern med `AI_MONITOR_DRY_OPEN=1`. Förväntat:
     - status 0;
     - `GET /` svarar 200 i 10 s efter att launchern avslutats.
  3. **Vakthunden.** Gör som `e2e-watchdog.sh`: en FIFO som `sessions/stall.json` i fixturkopian.
     - Förväntat: inom 60 s får tjänsten en ny `MainPID` som svarar på `/`.
     - Loggen innehåller `systemctl --user restart`.
  4. Städa i `trap`: `uninstall-app`, sedan `daemon-reload`, och ta bort temp-katalogerna.
     - Förväntat: `systemctl --user show -p LoadState` ger `not-found`.
- [ ] **Steg 2:** `npm run e2e-linux` på Omarchy. Förväntat: `PASS` och status 0. Kör det en gång till. Förväntat:
  `PASS`, så att det är bevisat att städningen fungerar.
- [ ] **Steg 3: README.** Lägg till ett avsnitt "Linux (Omarchy)" som beskriver:
  - Node 22 via mise, med `PATH`-formen från Task 6;
  - `install-app`, `stop` och `uninstall-app`, med sökvägarna från specens tabell;
  - att appen startas från app-launchern;
  - `AI_MONITOR_BROWSER`;
  - att `--unload` bara finns på macOS, och att `make-icon` och `e2e-app`/`e2e-watchdog` bara körs på macOS;
  - `npm run e2e-linux`.
  - Statusradsavsnittet får en rad om datakatalogen på Linux.
  - macOS-texten ändras inte, utom där en sökväg nu är "på macOS".
- [ ] **Steg 4:** `T` och `npm run typecheck`. Förväntat: allt passerar.
- [ ] **Steg 5:** `git commit -m "test: add a real systemd check for linux and document the linux install"`.

## Ordning och vågor
- **Task 1 först.** Den ger en grön baslinje och golden-snapshoten, och allt annat står på den.
- **Våg 2, i följd:** Task 2 och sedan Task 3. Båda ändrar `platform.mjs` och `open-args.mjs`. Task 4 rör bara
  `src/server/recovery.ts` och kan köras parallellt med dem.
- **Våg 3, i följd:** Task 5, Task 6 och sist Task 7.
- **Kontrollpunkter efter Task 7** (controller och Johan):
  1. **På Omarchy:**
     1. `PATH="$(mise where node@22)/bin:$PATH" npm run build && npm run install-app`.
     2. Starta "AI Monitor" från app-launchern. Fönstret ska öppnas med agenterna.
     3. Stäng fönstret och starta appen igen. Servern ska återanvändas, utan omstart i loggen.
     4. `npm run stop`, och starta från launchern igen.
     5. `npm run statusline`. Lägg in raden och kontrollera att usage-panelen (`U`) får data.
     6. `npm run uninstall-app`.
  2. **På Macen**, för att bevisa att macOS inte har gått sönder:
     1. Checka ut grenen.
     2. `nvm use 22 && npm test`. Alla tester ska passera, inklusive de gate:ade och `darwin-golden`.
     3. `npm run e2e-app -- preloaded`, `npm run e2e-app -- fallback` och `npm run e2e-watchdog`.
     4. `npm run build && npm run install-app`, och starta appen från Docken.
  3. **Slutgranskning** av hela grenen med review-skillen, sedan PR. Johan pushar.

## Definition of done
Grenen får mergas till `master` först när **alla** punkter nedan är uppfyllda. Linux-punkterna har prioritet och görs
först; macOS-punkterna görs av Johan på Macen och är ett krav före merge.

**Linux (Omarchy)**
1. `npm test` och `npm run typecheck` är gröna under Node 22. macOS-testerna visas som skipped och inget fallerar.
2. `npm run e2e-linux` passerar två gånger i rad mot riktig systemd:
   - servern lever kvar efter launchern;
   - vakthunden ger en ny `MainPID`;
   - städningen lämnar inget kvar.
3. Johan har testat för hand:
   - installation, och sedan start från app-launchern, som visar agenterna;
   - en andra start återanvänder servern;
   - `npm run stop` fungerar;
   - statusraden fyller usage-panelen (`U`);
   - avinstallationen behåller loggen, profilen och usage-datan.

**macOS (Johan, på Macen)**
4. `test/scripts/__snapshots__/darwin-golden.test.ts.snap` är identisk med den från Task 1.
5. `npm test` är grönt på Macen, inklusive de tester som är skipped på Linux.
6. `npm run e2e-app -- preloaded`, `npm run e2e-app -- fallback` och `npm run e2e-watchdog` passerar.
7. En ominstallerad `AI Monitor.app` startar från Docken som tidigare.

**Process**
8. Varje task är granskad och committad: Conventional Commits, utan `Co-Authored-By`, och ingen push från agenten.
9. Slutgranskningen av hela grenen har inga öppna fynd.
10. README beskriver Linux-installationen, och specens icke-mål är fortfarande utanför.
11. Johan pushar och öppnar PR:en. Agenten mergar och pushar aldrig.
