import { describe, it, expect } from 'vitest';
import { openCommand } from '../../scripts/open-args.mjs';

const HOME = '/Users/x';
const PROFILE = '/Users/x/Library/Application Support/ai-monitor/chrome-profile';
const run = (argv: string[], env: Record<string, string | undefined> = {}) => openCommand({ argv, env, home: HOME, cwd: '/Users/x/personal/ai-monitor', platform: 'darwin' });

describe('npm run open', () => {
  it('without --theme the URL has no ?theme (the screen\'s remembered theme is used)', () => {
    const c = run([]);
    expect(c.url).toBe('http://127.0.0.1:4317/');
    expect(c.args.join(' ')).not.toContain('theme=');
  });

  it('--theme and --sim end up in the URL; PORT moves it', () => {
    expect(run(['--theme=reef']).url).toBe('http://127.0.0.1:4317/?theme=reef');
    expect(run(['--sim=24']).url).toBe('http://127.0.0.1:4317/?sim=24');
    expect(run(['--theme', 'terminal', '--sim=5'], { PORT: '4400' }).url).toBe('http://127.0.0.1:4400/?theme=terminal&sim=5');
  });

  it('launches Chrome as an app window with a dedicated profile and no extensions', () => {
    const c = run(['--theme=reef']);
    expect(c.command).toBe('open');
    expect(c.args).toEqual([
      '-na', 'Google Chrome', '--args',
      `--user-data-dir=${PROFILE}`,
      '--app=http://127.0.0.1:4317/?theme=reef',
      '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    ]);
    expect(c.profileDir).toBe(PROFILE);
  });

  it('--profile-dir overrides the profile (relative to the cwd, ~ expanded)', () => {
    expect(run(['--profile-dir=/tmp/aim-profile']).profileDir).toBe('/tmp/aim-profile');
    expect(run(['--profile-dir=profiles/dell']).profileDir).toBe('/Users/x/personal/ai-monitor/profiles/dell');
    expect(run(['--profile-dir=~/chrome/aim']).profileDir).toBe('/Users/x/chrome/aim');
    expect(run(['--profile-dir=/tmp/p']).args).toContain('--user-data-dir=/tmp/p');
  });

  it('never puts the profile under ~/.claude (or CLAUDE_HOME)', () => {
    expect(() => run(['--profile-dir=/Users/x/.claude/chrome'])).toThrow(/\.claude/);
    expect(() => run(['--profile-dir=~/.claude'])).toThrow(/\.claude/);
    expect(() => run(['--profile-dir=/data/claude-home/p'], { CLAUDE_HOME: '/data/claude-home' })).toThrow(/claude-home/);
    expect(run(['--profile-dir=/Users/x/.claude-profiles/p']).profileDir).toBe('/Users/x/.claude-profiles/p');
  });

  it('rejects unknown options', () => {
    expect(() => run(['--them=reef'])).toThrow();
  });
});
