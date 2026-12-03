// npm run uninstall-app [-- --dest=<dir>] [--launch-agents-dir=<dir>] [--label=<label>]
// Boots the server's LaunchAgent out of launchd if it is loaded, removes its plist and "AI Monitor.app" (only if the
// bundle is ours: CFBundleIdentifier local.ai-monitor). Keeps the log and the Chrome profile and prints their paths.
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULT_LABEL, uninstallBundle } from './app-bundle.mjs';
import { statePaths } from './app-state.mjs';
import { defaultProfileDir } from './open-args.mjs';

const { values } = parseArgs({
  options: { dest: { type: 'string' }, 'launch-agents-dir': { type: 'string' }, label: { type: 'string' } },
});
if (values.dest === '') {
  console.error('uninstall-app: --dest must not be empty');
  process.exit(1);
}
const home = homedir();
try {
  await uninstallBundle({
    dest: resolve(values.dest ?? join(home, 'Applications')),
    launchAgentsDir: resolve(values['launch-agents-dir'] ?? join(home, 'Library', 'LaunchAgents')),
    label: values.label ?? DEFAULT_LABEL,
    logFile: statePaths({ env: process.env, home }).logFile,
    profileDir: defaultProfileDir(home),
    log: (m) => console.log(m),
  });
} catch (e) {
  console.error(`uninstall-app: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
