import { describe, it, expect } from 'vitest';
import { appPaths, xdgDir } from '../../scripts/platform.mjs';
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
