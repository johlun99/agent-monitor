// Where ai-monitor keeps its data, state, log and Chrome profile, per platform. Imported by statusline.mjs, so it must
// stay Node 18 compatible (no Node 22 APIs, no import.meta.dirname). src/server/config.ts duplicates the data dir rule.
import { isAbsolute, join } from 'node:path';

const XDG_DEFAULTS = {
  XDG_DATA_HOME: ['.local', 'share'],
  XDG_STATE_HOME: ['.local', 'state'],
  XDG_CONFIG_HOME: ['.config'],
};

/** An XDG base directory: the env value when it is absolute (the spec says to ignore relative ones), else the default. */
export function xdgDir(env, name, home) {
  const value = env[name];
  if (value && isAbsolute(value)) return value;
  return join(home, ...XDG_DEFAULTS[name]);
}

/**
 * All paths the app uses. macOS keeps today's layout under ~/Library; Linux follows XDG.
 * AI_MONITOR_DATA_DIR replaces usageDir; AI_MONITOR_STATE_DIR replaces stateDir, logFile and pidFile.
 */
export function appPaths({ platform, env, home }) {
  let dataDir;
  let stateDir;
  let logFile;
  if (platform === 'linux') {
    dataDir = join(xdgDir(env, 'XDG_DATA_HOME', home), 'ai-monitor');
    stateDir = join(xdgDir(env, 'XDG_STATE_HOME', home), 'ai-monitor');
    logFile = join(stateDir, 'server.log');
  } else {
    dataDir = join(home, 'Library', 'Application Support', 'ai-monitor');
    stateDir = dataDir;
    logFile = join(home, 'Library', 'Logs', 'ai-monitor', 'server.log');
  }
  const override = env.AI_MONITOR_STATE_DIR;
  if (override) {
    stateDir = override;
    logFile = join(override, 'server.log');
  }
  return {
    dataDir,
    usageDir: env.AI_MONITOR_DATA_DIR || join(dataDir, 'usage'),
    profileDir: join(dataDir, 'chrome-profile'),
    backupDir: join(dataDir, 'backup'),
    binDir: join(dataDir, 'bin'),
    stateDir,
    logFile,
    pidFile: join(stateDir, 'server.pid'),
  };
}
