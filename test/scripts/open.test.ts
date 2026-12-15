import { describe, it, expect } from 'vitest';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

describe('npm run open on linux', () => {
  const LHOME = '/home/x';
  const lrun = (argv: string[], env: Record<string, string | undefined> = {}, which: (n: string) => string | undefined = (n) => (n === 'chromium' ? '/usr/bin/chromium' : undefined)) =>
    openCommand({ argv, env, home: LHOME, cwd: '/home/x/r', platform: 'linux', which });

  it('starts the browser directly, detached, with the same flags', () => {
    const c = lrun(['--theme=reef']);
    expect(c.command).toBe('/usr/bin/chromium');
    expect(c.args[0]).toBe('--user-data-dir=/home/x/.local/share/ai-monitor/chrome-profile');
    expect(c.args).toContain('--app=http://127.0.0.1:4317/?theme=reef');
    expect(c.args).toHaveLength(5);
    expect(c.detached).toBe(true);
  });

  it('AI_MONITOR_BROWSER wins over PATH', () => {
    expect(lrun([], { AI_MONITOR_BROWSER: '/opt/b/brave' }).command).toBe('/opt/b/brave');
  });

  it('throws a hint about AI_MONITOR_BROWSER when no browser is found', () => {
    expect(() => lrun([], {}, () => undefined)).toThrow(/AI_MONITOR_BROWSER/);
  });

  it('a bad AI_MONITOR_BROWSER gives a message naming the value', () => {
    expect(() => lrun([], { AI_MONITOR_BROWSER: 'no-such-browser' })).toThrow('AI_MONITOR_BROWSER is set to "no-such-browser" but that is not an executable browser');
  });

  it('an absolute AI_MONITOR_BROWSER that is not executable is refused (real X_OK check by default)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ai-monitor-open-'));
    try {
      const plain = join(dir, 'brave');
      await writeFile(plain, '');
      const r = () => openCommand({ argv: [], env: { AI_MONITOR_BROWSER: plain }, home: LHOME, cwd: '/home/x/r', platform: 'linux' });
      expect(r).toThrow(`AI_MONITOR_BROWSER is set to "${plain}" but that is not an executable browser`);
      await chmod(plain, 0o755);
      expect(r().command).toBe(plain);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('never puts the profile under ~/.claude', () => {
    expect(() => lrun(['--profile-dir=/home/x/.claude/chrome'])).toThrow(/\.claude/);
  });

  it('the default profile follows XDG_DATA_HOME like the other data paths (a relative one is ignored)', () => {
    expect(lrun([], { XDG_DATA_HOME: '/data/xdg' }).profileDir).toBe('/data/xdg/ai-monitor/chrome-profile');
    expect(lrun([], { XDG_DATA_HOME: 'rel/xdg' }).profileDir).toBe('/home/x/.local/share/ai-monitor/chrome-profile');
  });

  it('macOS is not detached', () => {
    expect(run([]).detached).toBe(false);
  });

  it('XDG_DATA_HOME does not move the macOS profile', () => {
    expect(run([], { XDG_DATA_HOME: '/data/xdg' }).profileDir).toBe(PROFILE);
  });
});
