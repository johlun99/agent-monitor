// npm run uninstall-app [-- --dest=<dir>] [--launch-agents-dir=<dir>] [--label=<label>]
// Boots the server's LaunchAgent out of launchd if it is loaded, removes its plist and "AI Monitor.app" (only if the
// bundle is ours: CFBundleIdentifier local.ai-monitor). Keeps the log and the Chrome profile and prints their paths.
// Linux: [--data-dir=<dir>] [--unit-dir=<dir>] [--applications-dir=<dir>] [--label=<label>]: stops the unit, removes
// the unit, the .desktop entry, the launcher, the wrapper and the icon (only files with X-AI-Monitor=1).
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULT_LABEL, uninstallBundle } from './app-bundle.mjs';
import { statePaths } from './app-state.mjs';
import { uninstallLinuxApp } from './linux-app.mjs';
import { defaultProfileDir } from './open-args.mjs';
import { appPaths, xdgDir } from './platform.mjs';

if (process.platform === 'linux') {
  const { values } = parseArgs({
    options: {
      'data-dir': { type: 'string' },
      'unit-dir': { type: 'string' },
      'applications-dir': { type: 'string' },
      label: { type: 'string' },
    },
  });
  for (const o of ['data-dir', 'unit-dir', 'applications-dir']) {
    if (values[o] === '') {
      console.error(`uninstall-app: --${o} must not be empty`);
      process.exit(1);
    }
  }
  const home = homedir();
  const paths = appPaths({ platform: 'linux', env: process.env, home });
  try {
    await uninstallLinuxApp({
      dataDir: resolve(values['data-dir'] ?? paths.dataDir),
      unitDir: resolve(values['unit-dir'] ?? join(xdgDir(process.env, 'XDG_CONFIG_HOME', home), 'systemd', 'user')),
      applicationsDir: resolve(values['applications-dir'] ?? join(xdgDir(process.env, 'XDG_DATA_HOME', home), 'applications')),
      label: values.label ?? DEFAULT_LABEL,
      logFile: paths.logFile,
      profileDir: defaultProfileDir(home, 'linux'),
      usageDir: paths.usageDir,
      log: (m) => console.log(m),
    });
  } catch (e) {
    console.error(`uninstall-app: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }
} else {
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
}
