// Where ai-monitor keeps its data, state, log and Chrome profile, per platform. Imported by statusline.mjs, so it must
// stay Node 18 compatible (no Node 22 APIs, no import.meta.dirname). src/server/config.ts duplicates the data dir rule.
import { accessSync, constants } from 'node:fs';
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

/** Chromium-based browsers tried on Linux, in order of preference. */
export const BROWSERS = ['chromium', 'google-chrome-stable', 'google-chrome', 'brave'];

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/** The browser to use on Linux: AI_MONITOR_BROWSER (looked up on PATH unless absolute), else the first of BROWSERS found. */
export function findBrowser({ env, which }) {
  const chosen = env.AI_MONITOR_BROWSER;
  if (chosen) return isAbsolute(chosen) ? chosen : which(chosen);
  for (const name of BROWSERS) {
    const found = which(name);
    if (found) return found;
  }
  return undefined;
}

/** Looks `name` up on process.env.PATH; returns the first executable match. */
export function realWhich(name) {
  for (const dir of (process.env.PATH ?? '').split(':')) {
    if (!dir) continue;
    const candidate = join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // not here, try the next PATH entry
    }
  }
  return undefined;
}

/** The browser executable for the screenshot and smoke scripts. */
export function chromeBinary({ platform, env, which }) {
  if (platform === 'darwin') return MAC_CHROME;
  const found = findBrowser({ env, which });
  if (!found) throw new Error(`no Chromium-based browser found (tried ${BROWSERS.join(', ')}); set AI_MONITOR_BROWSER`);
  return found;
}
