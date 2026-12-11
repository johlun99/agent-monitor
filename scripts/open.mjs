// npm run open [-- --theme=<id>] [--sim=<n>] [--profile-dir=<dir>]
// AI_MONITOR_DRY_OPEN=1 prints the command instead of running it.
// Opens the running server (npm start) in a Chrome app window with its own profile (see scripts/open-args.mjs).
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { openCommand } from './open-args.mjs';

let cmd;
try {
  // INIT_CWD: where `npm run open` was typed, so a relative --profile-dir means what it says
  cmd = openCommand({ argv: process.argv.slice(2), env: process.env, home: homedir(), cwd: process.env.INIT_CWD ?? process.cwd() });
} catch (e) {
  console.error(`open: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
if (process.env.AI_MONITOR_DRY_OPEN === '1') {
  // The app launcher's tests: show what would run, open nothing.
  console.log([cmd.command, ...cmd.args].join(' '));
  process.exit(0);
}
await mkdir(cmd.profileDir, { recursive: true });
if (cmd.detached) {
  spawn(cmd.command, cmd.args, { detached: true, stdio: 'ignore' })
    .on('error', (e) => { console.error(`open: could not start ${cmd.command}: ${e.message}`); process.exit(1); })
    .unref();
}
else spawn(cmd.command, cmd.args, { stdio: 'inherit' });
