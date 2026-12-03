// Where the app launcher keeps its pid file and log, and the pure part of `npm run stop` (tested in
// test/scripts/app-bundle.test.ts). The launcher (scripts/app-bundle.mjs) mirrors statePaths in bash.
import { join } from 'node:path';

/**
 * AI_MONITOR_STATE_DIR (tests) puts the pid file and the log in one directory; otherwise they follow macOS convention:
 * pid under ~/Library/Application Support/ai-monitor, log under ~/Library/Logs/ai-monitor.
 */
export function statePaths({ env, home }) {
  const override = env.AI_MONITOR_STATE_DIR;
  if (override) return { stateDir: override, pidFile: join(override, 'server.pid'), logFile: join(override, 'server.log') };
  const stateDir = join(home, 'Library', 'Application Support', 'ai-monitor');
  return { stateDir, pidFile: join(stateDir, 'server.pid'), logFile: join(home, 'Library', 'Logs', 'ai-monitor', 'server.log') };
}

/**
 * What `npm run stop` should do with the pid file's text. Never kills a pid that is not our server (pid reuse):
 * the process's command line must mention dist/server/main.js.
 * @returns {{ action: 'not-running' | 'stale' | 'kill', pid?: number, message: string }}
 */
export function planStop({ pidText, isAlive, commandOf }) {
  if (pidText === undefined) return { action: 'not-running', message: 'no pid file: the app has not started a server' };
  const pid = Number(pidText.trim());
  if (!Number.isInteger(pid) || pid <= 0) return { action: 'stale', message: 'the pid file is not a pid; removing it' };
  if (!isAlive(pid)) return { action: 'stale', message: `no process ${pid}: the server is not running (stale pid file removed)` };
  if (!(commandOf(pid) ?? '').includes('dist/server/main.js')) {
    return { action: 'stale', message: `process ${pid} is not the ai-monitor server (stale pid file removed)` };
  }
  return { action: 'kill', pid, message: `stopping the server (pid ${pid})` };
}
