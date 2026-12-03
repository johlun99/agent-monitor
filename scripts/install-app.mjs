// npm run install-app [-- --dest=<dir>]
// Builds "AI Monitor.app" (default ~/Applications): a launcher that starts the server when needed and opens the window.
// Run it under `nvm use 22`: that Node's absolute path is baked into the launcher. Replaces an existing bundle.
// Uninstall: rm -rf ~/Applications/"AI Monitor.app" (and `npm run stop` for a server it started).
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { installBundle, repoDirFrom } from './app-bundle.mjs';

const { values } = parseArgs({ options: { dest: { type: 'string' } } });
if (values.dest === '') {
  console.error('install-app: --dest must not be empty');
  process.exit(1);
}
const dest = resolve(values.dest ?? join(homedir(), 'Applications'));
const repoDir = repoDirFrom(import.meta.url);
try {
  const app = await installBundle({ dest, repoDir, nodePath: process.execPath });
  console.log(app);
} catch (e) {
  console.error(`install-app: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
