import { describe, it, expect } from 'vitest';
import { infoPlist, launcherScript, serverWrapperScript, launchAgentPlist } from '../../scripts/app-bundle.mjs';
import { statePaths } from '../../scripts/app-state.mjs';
import { defaultProfileDir, openCommand } from '../../scripts/open-args.mjs';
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
