// npm run install-app [-- --dest=<dir>] [--launch-agents-dir=<dir>] [--label=<label>] [--port=<n>] [--claude-home=<dir>]
// Builds "AI Monitor.app" (default ~/Applications) and the LaunchAgent that runs its server
// (default ~/Library/LaunchAgents/local.ai-monitor.server.plist, not loaded at login: the app starts it on demand).
// Run it under `nvm use 22`: that Node's absolute path is baked into the launcher. Replaces an existing bundle.
// A loaded job is booted out first so that a changed plist applies. The options are for tests (temp dirs, a test
// label, a free port, a fixture Claude directory); dest, label and port are baked consistently into launcher, wrapper and plist.
// Uninstall: npm run uninstall-app.
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULT_LABEL, installBundle, repoDirFrom } from './app-bundle.mjs';
import { statePaths } from './app-state.mjs';

const { values } = parseArgs({
  options: {
    dest: { type: 'string' },
    'launch-agents-dir': { type: 'string' },
    label: { type: 'string' },
    port: { type: 'string' },
    'claude-home': { type: 'string' },
  },
});
if (values.dest === '') {
  console.error('install-app: --dest must not be empty');
  process.exit(1);
}
const home = homedir();
const { logFile, pidFile } = statePaths({ env: process.env, home });
try {
  const app = await installBundle({
    dest: resolve(values.dest ?? join(home, 'Applications')),
    repoDir: repoDirFrom(import.meta.url),
    nodePath: process.execPath,
    launchAgentsDir: resolve(values['launch-agents-dir'] ?? join(home, 'Library', 'LaunchAgents')),
    label: values.label ?? DEFAULT_LABEL,
    port: values.port ?? 4317,
    logFile,
    claudeHome: values['claude-home'] === undefined ? undefined : resolve(values['claude-home']),
    legacyPidFile: pidFile,
    log: (m) => console.log(m),
  });
  console.log(app);
} catch (e) {
  console.error(`install-app: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
