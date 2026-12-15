import { describe, it, expect } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BROWSERS, appPaths, chromeBinary, findBrowser, realWhich, xdgDir } from '../../scripts/platform.mjs';
import { dataDir as scriptDataDir } from '../../scripts/statusline.mjs';
import { dataDir as serverDataDir } from '../../src/server/config.js';

describe('appPaths', () => {
  it('darwin keeps today\'s paths', () => {
    expect(appPaths({ platform: 'darwin', env: {}, home: '/Users/x' })).toEqual({
      dataDir: '/Users/x/Library/Application Support/ai-monitor',
      usageDir: '/Users/x/Library/Application Support/ai-monitor/usage',
      profileDir: '/Users/x/Library/Application Support/ai-monitor/chrome-profile',
      backupDir: '/Users/x/Library/Application Support/ai-monitor/backup',
      binDir: '/Users/x/Library/Application Support/ai-monitor/bin',
      stateDir: '/Users/x/Library/Application Support/ai-monitor',
      logFile: '/Users/x/Library/Logs/ai-monitor/server.log',
      pidFile: '/Users/x/Library/Application Support/ai-monitor/server.pid',
    });
  });

  it('linux follows XDG defaults', () => {
    expect(appPaths({ platform: 'linux', env: {}, home: '/home/x' })).toEqual({
      dataDir: '/home/x/.local/share/ai-monitor',
      usageDir: '/home/x/.local/share/ai-monitor/usage',
      profileDir: '/home/x/.local/share/ai-monitor/chrome-profile',
      backupDir: '/home/x/.local/share/ai-monitor/backup',
      binDir: '/home/x/.local/share/ai-monitor/bin',
      stateDir: '/home/x/.local/state/ai-monitor',
      logFile: '/home/x/.local/state/ai-monitor/server.log',
      pidFile: '/home/x/.local/state/ai-monitor/server.pid',
    });
  });

  it('linux honours absolute XDG_DATA_HOME and XDG_STATE_HOME', () => {
    const p = appPaths({ platform: 'linux', env: { XDG_DATA_HOME: '/d', XDG_STATE_HOME: '/s' }, home: '/home/x' });
    expect(p.usageDir).toBe('/d/ai-monitor/usage');
    expect(p.logFile).toBe('/s/ai-monitor/server.log');
  });

  it.each(['', 'rel/dir'])('ignores XDG_DATA_HOME %j (empty or relative)', (v) => {
    const p = appPaths({ platform: 'linux', env: { XDG_DATA_HOME: v, XDG_STATE_HOME: v }, home: '/home/x' });
    expect(p.usageDir).toBe('/home/x/.local/share/ai-monitor/usage');
    expect(p.logFile).toBe('/home/x/.local/state/ai-monitor/server.log');
  });

  it.each(['darwin', 'linux'] as const)('AI_MONITOR_STATE_DIR replaces state, log and pid on %s', (platform) => {
    const p = appPaths({ platform, env: { AI_MONITOR_STATE_DIR: '/t' }, home: '/home/x' });
    expect([p.stateDir, p.logFile, p.pidFile]).toEqual(['/t', '/t/server.log', '/t/server.pid']);
  });

  it('AI_MONITOR_DATA_DIR replaces usageDir only', () => {
    const p = appPaths({ platform: 'linux', env: { AI_MONITOR_DATA_DIR: '/u' }, home: '/home/x' });
    expect(p.usageDir).toBe('/u');
    expect(p.profileDir).toBe('/home/x/.local/share/ai-monitor/chrome-profile');
  });
});

describe('xdgDir', () => {
  it('defaults for each name', () => {
    expect(xdgDir({}, 'XDG_DATA_HOME', '/h')).toBe('/h/.local/share');
    expect(xdgDir({}, 'XDG_STATE_HOME', '/h')).toBe('/h/.local/state');
    expect(xdgDir({}, 'XDG_CONFIG_HOME', '/h')).toBe('/h/.config');
    expect(xdgDir({ XDG_CONFIG_HOME: '/c' }, 'XDG_CONFIG_HOME', '/h')).toBe('/c');
  });
});

describe('dataDir cross-check', () => {
  const envs = [{}, { XDG_DATA_HOME: '/d' }, { XDG_DATA_HOME: '' }, { XDG_DATA_HOME: 'rel/dir' }, { AI_MONITOR_DATA_DIR: '/u' }];
  for (const [platform, home] of [['darwin', '/Users/x'], ['linux', '/home/x']] as const) {
    it.each(envs)(`statusline = server = appPaths().usageDir on ${platform} with %j`, (env) => {
      const expected = appPaths({ platform, env, home }).usageDir;
      expect(scriptDataDir(env, home, platform)).toBe(expected);
      expect(serverDataDir(env, home, platform)).toBe(expected);
    });
  }

  it('refuses a data dir under ~/.claude in both implementations', () => {
    const env = { AI_MONITOR_DATA_DIR: '/home/x/.claude/u' };
    expect(() => scriptDataDir(env, '/home/x', 'linux')).toThrow();
    expect(() => serverDataDir(env, '/home/x', 'linux')).toThrow();
  });
});

describe('browser lookup', () => {
  const only = (...names: string[]) => (n: string) => (names.includes(n) ? `/usr/bin/${n}` : undefined);

  it('findBrowser follows the BROWSERS order', () => {
    expect(findBrowser({ env: {}, which: only('brave', 'google-chrome') })).toBe('/usr/bin/google-chrome');
    expect(findBrowser({ env: {}, which: only(...BROWSERS) })).toBe('/usr/bin/chromium');
    expect(findBrowser({ env: {}, which: only() })).toBeUndefined();
  });

  it('AI_MONITOR_BROWSER: absolute as is, relative via which', () => {
    expect(findBrowser({ env: { AI_MONITOR_BROWSER: '/opt/b/brave' }, which: only() })).toBe('/opt/b/brave');
    expect(findBrowser({ env: { AI_MONITOR_BROWSER: 'brave' }, which: only('brave') })).toBe('/usr/bin/brave');
  });

  it('AI_MONITOR_BROWSER that is not found throws a message naming the value', () => {
    expect(() => findBrowser({ env: { AI_MONITOR_BROWSER: 'nope' }, which: only('chromium') })).toThrow('AI_MONITOR_BROWSER is set to "nope" but that is not an executable browser');
    expect(() => chromeBinary({ platform: 'linux', env: { AI_MONITOR_BROWSER: 'nope' }, which: only('chromium') })).toThrow('AI_MONITOR_BROWSER is set to "nope" but that is not an executable browser');
  });

  it('an absolute AI_MONITOR_BROWSER must be executable (X_OK)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ai-monitor-browser-'));
    try {
      const plain = join(dir, 'plain');
      const exe = join(dir, 'exe');
      await writeFile(plain, '');
      await writeFile(exe, '', { mode: 0o755 });
      expect(() => findBrowser({ env: { AI_MONITOR_BROWSER: plain }, which: realWhich })).toThrow(`AI_MONITOR_BROWSER is set to "${plain}" but that is not an executable browser`);
      expect(() => findBrowser({ env: { AI_MONITOR_BROWSER: join(dir, 'missing') }, which: realWhich })).toThrow('not an executable browser');
      expect(findBrowser({ env: { AI_MONITOR_BROWSER: exe }, which: realWhich })).toBe(exe);
      expect(() => findBrowser({ env: { AI_MONITOR_BROWSER: '/opt/b/brave' }, which: only(), canExec: () => false })).toThrow('not an executable browser');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('chromeBinary: darwin gives Chrome without calling which; linux throws when nothing is found', () => {
    const which = () => { throw new Error('which must not be called'); };
    expect(chromeBinary({ platform: 'darwin', env: {}, which })).toBe('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    expect(() => chromeBinary({ platform: 'linux', env: {}, which: only() })).toThrow(/tried chromium, google-chrome-stable, google-chrome, brave\); set AI_MONITOR_BROWSER/);
  });

  it('chromeBinary: only linux looks for a browser; every other platform keeps the fixed Chrome path, as before', () => {
    const which = () => { throw new Error('which must not be called'); };
    for (const platform of ['freebsd', 'win32'] as const) {
      expect(chromeBinary({ platform, env: { AI_MONITOR_BROWSER: '/opt/b/brave' }, which })).toBe('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    }
  });
});
