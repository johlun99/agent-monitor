// The pure part of `npm run open`: which command to run and with which arguments (tested in test/scripts/open.test.ts).
import { isAbsolute, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { appPaths, chromeBinary, realWhich } from './platform.mjs';

/**
 * Chrome's own profile for the monitor: extensions (e.g. Vimium) stay out and window placement is remembered apart.
 * env only matters on Linux (XDG_DATA_HOME); the macOS profile is always under ~/Library/Application Support.
 */
export const defaultProfileDir = (home, platform = process.platform, env = {}) =>
  appPaths({ platform, env, home }).profileDir;

const inside = (dir, parent) => {
  const rel = relative(parent, dir);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

/**
 * `npm run open [-- --theme=<id>] [--sim=<n>] [--profile-dir=<dir>]` → `open -na "Google Chrome" --args …` on macOS,
 * the Chromium-based browser itself (detached) on Linux.
 * `?theme=` is only added when --theme is given, so each screen's remembered theme is used otherwise.
 * Throws on unknown options and on a profile dir under ~/.claude (or CLAUDE_HOME).
 */
export function openCommand({ argv, env, home, cwd, platform = process.platform, which = realWhich }) {
  const { values } = parseArgs({
    args: argv,
    options: { theme: { type: 'string' }, sim: { type: 'string' }, 'profile-dir': { type: 'string' } },
  });
  const port = env.PORT ?? '4317';
  const query = new URLSearchParams();
  if (values.theme) query.set('theme', values.theme);
  if (values.sim) query.set('sim', values.sim);
  const q = query.toString();
  const url = `http://127.0.0.1:${port}/${q ? `?${q}` : ''}`;

  const raw = values['profile-dir'];
  const profileDir = raw === undefined ? defaultProfileDir(home, platform, env)
    : resolve(cwd, raw === '~' || raw.startsWith('~/') ? join(home, raw.slice(1)) : raw);
  for (const claude of [join(home, '.claude'), env.CLAUDE_HOME].filter(Boolean)) {
    if (inside(profileDir, resolve(claude))) throw new Error(`the Chrome profile must not be under ${claude}: ${profileDir}`);
  }

  const flags = [
    `--user-data-dir=${profileDir}`,
    `--app=${url}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  ];
  if (platform === 'linux') {
    return { command: chromeBinary({ platform, env, which }), args: flags, url, profileDir, detached: true };
  }
  return { command: 'open', args: ['-na', 'Google Chrome', '--args', ...flags], url, profileDir, detached: false };
}
