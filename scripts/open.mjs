// npm run open [-- --theme=<id>] [--sim=<n>] [--profile-dir=<dir>]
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
await mkdir(cmd.profileDir, { recursive: true });
spawn(cmd.command, cmd.args, { stdio: 'inherit' });
