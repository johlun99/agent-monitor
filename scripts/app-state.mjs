// Where the app keeps its log, and the launchd side of `npm run stop` (job state and the stop plan; the plan is pure
// given an injected exec, tested in test/scripts/app-bundle.test.ts).
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

/**
 * AI_MONITOR_STATE_DIR (tests) puts the log in one directory; otherwise it follows macOS convention: log under
 * ~/Library/Logs/ai-monitor. pidFile is only the pid file that T13's launcher wrote (install-app removes it).
 */
export function statePaths({ env, home }) {
  const override = env.AI_MONITOR_STATE_DIR;
  if (override) return { stateDir: override, pidFile: join(override, 'server.pid'), logFile: join(override, 'server.log') };
  const stateDir = join(home, 'Library', 'Application Support', 'ai-monitor');
  return { stateDir, pidFile: join(stateDir, 'server.pid'), logFile: join(home, 'Library', 'Logs', 'ai-monitor', 'server.log') };
}

/** The real exec for launchctl and friends: (cmd, args) => { status, stdout, stderr }. Tests inject a fake instead. */
export const realExec = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
};

/** The launchd service target of the server job in the user's GUI domain. */
export const jobTarget = ({ label, uid }) => `gui/${uid}/${label}`;

/** Reads `launchctl print gui/<uid>/<label>`: is the job loaded, is it running, and its pid. */
export function jobState({ label, uid, exec }) {
  const r = exec('launchctl', ['print', jobTarget({ label, uid })]);
  if (r.status !== 0) return { loaded: false, running: false };
  const state = /^\tstate = (.+)$/m.exec(r.stdout)?.[1]?.trim();
  const pid = /^\tpid = (\d+)$/m.exec(r.stdout)?.[1];
  if (state !== 'running') return { loaded: true, running: false };
  return pid ? { loaded: true, running: true, pid: Number(pid) } : { loaded: true, running: true };
}

const NOT_VIA_APP = 'a server started with `npm start` is stopped with Ctrl-C in its terminal';

/**
 * What `npm run stop` should do, decided from `launchctl print` only (it runs nothing else; stop.mjs runs `command`).
 * Without `unload`: SIGTERM to the running job (`launchctl kill`; the job stays loaded, the app starts it again on demand).
 * With `unload`: `launchctl bootout` of a loaded job.
 * @returns {{ action: 'not-loaded' | 'not-running' | 'kill' | 'bootout', pid?: number, command?: string[], message: string }}
 */
export function planStop({ label, uid, unload = false, exec }) {
  const target = jobTarget({ label, uid });
  const state = jobState({ label, uid, exec });
  if (!state.loaded) {
    return { action: 'not-loaded', message: `the server is not running via the app (${label} is not loaded in launchd); ${NOT_VIA_APP}` };
  }
  if (unload) return { action: 'bootout', command: ['launchctl', 'bootout', target], message: `unloading ${label} from launchd` };
  if (!state.running) {
    return { action: 'not-running', message: `the server is not running via the app (${label} is loaded but idle); ${NOT_VIA_APP}` };
  }
  return {
    action: 'kill', pid: state.pid, command: ['launchctl', 'kill', 'SIGTERM', target],
    message: `stopping the server (${label}${state.pid ? `, pid ${state.pid}` : ''})`,
  };
}
