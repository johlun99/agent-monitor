import { describe, it, expect } from 'vitest';
import { infoPlist, launcherScript, serverWrapperScript, launchAgentPlist } from '../../scripts/app-bundle.mjs';
import { statePaths } from '../../scripts/app-state.mjs';
import { defaultProfileDir, openCommand } from '../../scripts/open-args.mjs';
import { appPaths, chromeBinary } from '../../scripts/platform.mjs';
import { dataDir as scriptDataDir } from '../../scripts/statusline.mjs';
import { dataDir as serverDataDir } from '../../src/server/config.js';

// Frozen macOS output. Never update this snapshot with -u: a diff means macOS behaviour changed.
const NODE = '/Users/x/.nvm/versions/node/v22.1.0/bin/node';
const LABEL = 'local.ai-monitor.test-unit';
const LAUNCHER_OPTS = { repoDir: '/Users/x/my repo', nodePath: NODE, label: LABEL, plistPath: `/Users/x/Library/LaunchAgents/${LABEL}.plist`, port: 4317, logFile: '/Users/x/Library/Logs/ai-monitor/server.log' };
const PLIST_OPTS = {
  label: LABEL, wrapperPath: '/Applications/AI Monitor.app/Contents/MacOS/ai-monitor-server', repoDir: '/Users/x/my repo',
  logFile: '/Users/x/Library/Logs/ai-monitor/server.log', port: 4317,
};

describe('darwin golden output', () => {
  it('launcherScript', () => { expect(launcherScript(LAUNCHER_OPTS)).toMatchSnapshot(); });
  it('serverWrapperScript', () => { expect(serverWrapperScript({ repoDir: '/Users/x/my repo', nodePath: NODE })).toMatchSnapshot(); });
  it('launchAgentPlist without claudeHome', () => { expect(launchAgentPlist(PLIST_OPTS)).toMatchSnapshot(); });
  it('launchAgentPlist with claudeHome', () => { expect(launchAgentPlist({ ...PLIST_OPTS, claudeHome: '/tmp/ch' })).toMatchSnapshot(); });
  it('infoPlist', () => { expect(infoPlist({ version: '1.2.3' })).toMatchSnapshot(); });
  it('statePaths', () => { expect(statePaths({ env: {}, home: '/Users/x', platform: 'darwin' })).toMatchSnapshot(); });
  it('defaultProfileDir', () => { expect(defaultProfileDir('/Users/x', 'darwin')).toMatchSnapshot(); });
  it('openCommand', () => {
    const { command, args, url, profileDir } = openCommand({ argv: ['--theme=reef', '--sim=5'], env: {}, home: '/Users/x', cwd: '/Users/x/r', platform: 'darwin' });
    expect({ command, args, url, profileDir }).toMatchSnapshot(); // the fields of the original snapshot
  });
  it('dataDir from scripts/statusline.mjs', () => { expect(scriptDataDir({}, '/Users/x', 'darwin')).toMatchSnapshot(); });
  it('dataDir from src/server/config.ts', () => { expect(serverDataDir({}, '/Users/x', 'darwin')).toMatchSnapshot(); });
});

// The same values with the overrides and the Linux-only variables set. The literals are what master's code returns
// for the same input (master hard-coded the backup dir and the Chrome path); XDG_* and AI_MONITOR_BROWSER change
// nothing on macOS. Literals rather than snapshots, so the frozen snapshot file above stays untouched.
const HOME = '/Users/x';
const SUPPORT = '/Users/x/Library/Application Support/ai-monitor';
const XDG = { XDG_DATA_HOME: '/xdg/data', XDG_STATE_HOME: '/xdg/state', XDG_CONFIG_HOME: '/xdg/config' };
const ENV = { ...XDG, AI_MONITOR_STATE_DIR: '/tmp/s', AI_MONITOR_DATA_DIR: '/tmp/u', AI_MONITOR_BROWSER: '/opt/b/brave' };

describe('darwin golden values with env set', () => {
  it('statePaths follows AI_MONITOR_STATE_DIR and ignores XDG', () => {
    expect(statePaths({ env: ENV, home: HOME, platform: 'darwin' }))
      .toEqual({ stateDir: '/tmp/s', pidFile: '/tmp/s/server.pid', logFile: '/tmp/s/server.log' });
    expect(statePaths({ env: XDG, home: HOME, platform: 'darwin' }))
      .toEqual({ stateDir: SUPPORT, pidFile: `${SUPPORT}/server.pid`, logFile: '/Users/x/Library/Logs/ai-monitor/server.log' });
  });

  it('both dataDir functions follow AI_MONITOR_DATA_DIR and ignore XDG', () => {
    for (const dataDir of [scriptDataDir, serverDataDir]) {
      expect(dataDir(ENV, HOME, 'darwin')).toBe('/tmp/u');
      expect(dataDir(XDG, HOME, 'darwin')).toBe(`${SUPPORT}/usage`);
    }
  });

  it('the Chrome profile and the settings backup stay under Application Support', () => {
    expect(defaultProfileDir(HOME, 'darwin', ENV)).toBe(`${SUPPORT}/chrome-profile`);
    expect(appPaths({ platform: 'darwin', env: ENV, home: HOME }).backupDir).toBe(`${SUPPORT}/backup`);
  });

  it('openCommand gives the same command with the env set as without', () => {
    const open = (env: Record<string, string>) => openCommand({ argv: ['--theme=reef'], env, home: HOME, cwd: '/Users/x/r', platform: 'darwin' });
    expect(open(ENV)).toEqual(open({}));
  });

  it('chromeBinary is the fixed Chrome path for shots and smoke (AI_MONITOR_BROWSER is Linux only)', () => {
    expect(chromeBinary({ platform: 'darwin', env: ENV, which: () => undefined }))
      .toBe('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  });
});
