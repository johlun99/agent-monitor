# Linux (Omarchy): design

**Status:** utkast 2026-12-11, väntar på Johans godkännande.
**Plan:** `docs/superpowers/plans/2026-12-11-linux-omarchy.md`.

## Bakgrund

Monitorn byggdes på macOS. Kärnan (servern i `src/server`, webben i `src/web` och statusradsskriptet) är ren Node
och fungerar redan på Linux. Det som är bundet till macOS är förpackningen runt den:

- sökvägar under `~/Library`;
- launchd (`launchctl`) som kör servern och startar om den;
- `AI Monitor.app` med Info.plist och en launcher som använder `osascript` och BSD-`stat -f %m`;
- `open -na "Google Chrome"` och en hårdkodad Chrome-sökväg i `shots`, `smoke` och `make-icon`.

Baslinje på Linux under Node 22 (2026-12-11): 794 tester passerar och 22 fallerar.

- 17 fallerar för att de anropar `plutil` eller `launchctl`, eller kör Mac-launchern, som använder `stat -f`.
- 5 är temans röktester som når 5 s-gränsen när hela sviten körs parallellt. De passerar när de körs ensamma.

## Mål

1. Samma repo och samma `npm run`-kommandon fungerar på Omarchy (Arch, Hyprland, systemd, Chromium, mise):
   `install-app`, `stop`, `uninstall-app`, `open`, `statusline`, `shots` och `smoke`.
2. **macOS påverkas inte.** De genererade filerna, sökvägarna och kommandona på macOS ska vara byte för byte desamma
   som i dag. Det låses med snapshot-tester som körs på båda plattformarna.
3. `npm test` är grönt på både macOS och Linux.

## Icke-mål

- Att följa Omarchys tema (`~/.config/omarchy/current/theme`). Det är en senare idé.
- `make-icon` på Linux. Det bygger `.icns` för macOS; Linux använder `assets/icon.svg` direkt.
- Windows, eller andra Linux-varianter än en vanlig systemd-användarsession.
- Autostart vid inloggning (som på macOS startar inget av sig självt) och fönsterregler för Hyprland.

## Design

### Plattformsval

Valet görs vid körning med `process.platform`. `'linux'` ger Linux-varianten och allt annat ger dagens beteende.
Inga nya beroenden.

- **Funktioner som räknar ut sökvägar eller kommandon** tar `platform` som parameter, med `process.platform` som
  standardvärde. Då kan tester köra båda varianterna på vilken maskin som helst.
- **Ingångsskripten** (`install-app.mjs`, `uninstall-app.mjs`, `stop.mjs`) väljer gren direkt. macOS-grenen är dagens
  kod, oförändrad.

### Sökvägar (XDG på Linux)

| Vad | macOS (oförändrat) | Linux |
|---|---|---|
| Usage-data | `~/Library/Application Support/ai-monitor/usage` | `$XDG_DATA_HOME/ai-monitor/usage` |
| Chrome-profil | `~/Library/Application Support/ai-monitor/chrome-profile` | `$XDG_DATA_HOME/ai-monitor/chrome-profile` |
| Säkerhetskopia av settings | `~/Library/Application Support/ai-monitor/backup` | `$XDG_DATA_HOME/ai-monitor/backup` |
| Launcher och serverskript | i `AI Monitor.app` | `$XDG_DATA_HOME/ai-monitor/bin/` |
| Logg | `~/Library/Logs/ai-monitor/server.log` | `$XDG_STATE_HOME/ai-monitor/server.log` |
| Tjänst | `~/Library/LaunchAgents/<label>.plist` | `$XDG_CONFIG_HOME/systemd/user/<label>.service` |
| Appgenväg | `~/Applications/AI Monitor.app` | `$XDG_DATA_HOME/applications/ai-monitor.desktop` |

- Standardvärden: `XDG_DATA_HOME` = `~/.local/share`, `XDG_STATE_HOME` = `~/.local/state` och
  `XDG_CONFIG_HOME` = `~/.config`.
- En XDG-variabel räknas bara om den är en absolut sökväg (enligt XDG-specen). En tom eller relativ variabel ignoreras.
- `AI_MONITOR_DATA_DIR` och `AI_MONITOR_STATE_DIR` gäller som i dag, och har företräde.
- Inget får ligga under `~/.claude`.

### Tjänsten: systemd i stället för launchd

- En användarenhet, `<label>.service`. Standardlabeln är `local.ai-monitor.server`.
- Enheten har ingen `[Install]`-sektion och ingen `Restart=`. Inget startar vid inloggning, och inget startar om av
  sig självt. Det motsvarar `RunAtLoad false` utan `KeepAlive`.
- `ExecStart` kör serverskriptet med `/bin/bash`. Skriptet skriver själv sin utdata till loggen, så enheten behöver
  ingen loggsökväg. Det gör citeringen enklare.
- `X-AI-Monitor=1` i `[Unit]` markerar att filen är vår (systemd ignorerar `X-`-nycklar). Det motsvarar kontrollen
  av `CFBundleIdentifier`.
- En användartjänst lever kvar när launchern avslutas. Därför behövs inget motsvarande `LSUIElement`-trick på Linux.

### Launcher och appgenväg

- Launchern är ett bash-skript med samma flöde som på macOS:
  1. hitta Node 22;
  2. bygg `dist/` om den saknas;
  3. starta tjänsten, eller starta om den om sidan inte svarar eller servern kör ett annat bygge;
  4. vänta på sidan;
  5. `exec node scripts/open.mjs`.
- Skillnader mot macOS:
  - `systemctl --user start`/`restart` i stället för `launchctl`;
  - `stat -c %Y` i stället för `stat -f %m`;
  - fel visas med `notify-send` i stället för `osascript`;
  - `daemon-reload` körs när enheten inte är laddad.
- Node hittas i den här ordningen: den inbakade sökvägen, nvm, `mise where node@22` och sist PATH. mise-steget finns
  bara i Linux-varianten.
- Appgenvägen är en `.desktop`-fil med `X-AI-Monitor=1`, så att den syns i Omarchys app-launcher. Ikonen är
  `assets/icon.svg`, kopierad till datakatalogen.

### Webbläsare

- På Linux används `$AI_MONITOR_BROWSER` om den är satt. Annars används den första som finns på PATH av `chromium`,
  `google-chrome-stable`, `google-chrome` och `brave`.
- Samma flaggor som på macOS: `--app`, egen profil och inga tillägg.
- Webbläsaren startas fristående (`detached`), så att Node-processen kan avslutas.
- `shots` och `smoke` använder samma sökning på Linux.

### Omstart när pollningen fastnar

- `AI_MONITOR_SYSTEMD_UNIT` (satt av enheten) gör att vakthunden kör
  `systemctl --user --no-block restart <enhet>`.
- `--no-block` behövs: utan den skulle processen vänta i `spawnSync` på att systemd stoppar den, och SIGTERM-hanteraren
  kan inte köra under tiden.
- Etiketten för launchd går före, och resten fungerar som i dag.
- `AI_MONITOR_SYSTEMD_UNIT` läses bara på Linux. På macOS loggar vakthunden utan etikett samma rad som förut.

### Stoppa och avinstallera

- `npm run stop` stoppar tjänsten med `systemctl --user stop`. `--unload` finns bara på macOS; på Linux förklarar
  kommandot det och avslutar med status 1.
- `npm run uninstall-app` stoppar tjänsten och tar bort enheten, appgenvägen, `bin/` och ikonen. Det kör sedan
  `daemon-reload`.
- Loggen, Chrome-profilen och usage-datan behålls, och deras sökvägar skrivs ut.

### Tester

- Rena strängbyggare och planfunktioner testas på båda plattformarna, med `platform` som parameter.
- Det som kräver verktyg från macOS (`plutil`, `launchctl`, BSD-`stat`) körs bara på macOS (`it.runIf`). Det som
  kräver GNU-`stat` eller systemd körs bara på Linux.
- Snapshot-testerna för macOS-utdata körs överallt.
- `npm run e2e-linux` är den riktiga kontrollen mot systemd. Den ingår inte i `npm test` och motsvarar `e2e-app` och
  `e2e-watchdog`.
