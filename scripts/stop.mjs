// npm run stop: stops a server that AI Monitor.app started (the pid file in the state directory, see app-state.mjs).
import { execFileSync } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { planStop, statePaths } from './app-state.mjs';

const { pidFile } = statePaths({ env: process.env, home: homedir() });
const pidText = await readFile(pidFile, 'utf8').catch((e) => {
  if (e.code === 'ENOENT') return undefined;
  throw e;
});

const isAlive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};
const commandOf = (pid) => {
  try { return execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).trim(); } catch { return undefined; }
};

const plan = planStop({ pidText, isAlive, commandOf });
console.log(`stop: ${plan.message}`);
if (plan.action === 'kill') {
  process.kill(plan.pid, 'SIGTERM');
  for (let i = 0; i < 40 && isAlive(plan.pid); i++) await new Promise((r) => setTimeout(r, 100));
  if (isAlive(plan.pid)) {
    console.error(`stop: process ${plan.pid} is still running after 4 s`);
    process.exit(1);
  }
  console.log('stop: stopped');
}
if (plan.action !== 'not-running') await rm(pidFile, { force: true });
