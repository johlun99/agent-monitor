import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFile, spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BUNDLE_NAME, infoPlist, repoDirFrom, installBundle, launcherScript, shellQuote } from '../../scripts/app-bundle.mjs';
import { planStop, statePaths } from '../../scripts/app-state.mjs';

const REPO = resolve(import.meta.dirname, '../..');
const NODE = '/Users/x/.nvm/versions/node/v22.1.0/bin/node';

describe('Info.plist', () => {
  const xml = infoPlist({ version: '1.2.3' });
  const value = (key: string) => new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(xml)?.[1];

  it('has the keys and values from the brief', () => {
    expect(value('CFBundleName')).toBe('AI Monitor');
    expect(value('CFBundleDisplayName')).toBe('AI Monitor');
    expect(value('CFBundleIdentifier')).toBe('local.ai-monitor');
    expect(value('CFBundleExecutable')).toBe('ai-monitor');
    expect(value('CFBundleIconFile')).toBe('AppIcon');
    expect(value('CFBundlePackageType')).toBe('APPL');
    expect(value('LSMinimumSystemVersion')).toBe('12.0');
    expect(value('CFBundleShortVersionString')).toBe('1.2.3');
  });

  it('escapes the version and is valid plist XML', () => {
    expect(infoPlist({ version: '1<&>' })).toContain('1&lt;&amp;&gt;');
    if (process.platform !== 'darwin') return;
    const out = spawnSync('plutil', ['-lint', '-'], { input: xml, encoding: 'utf8' });
    expect(out.status, out.stdout + out.stderr).toBe(0);
  });
});

describe('launcher script', () => {
  const sh = launcherScript({ repoDir: '/Users/x/my repo', nodePath: NODE });

  it('is a strict bash script', () => {
    expect(sh.startsWith('#!/bin/bash\n')).toBe(true);
    expect(sh).toContain('set -euo pipefail');
  });

  it('bakes in the repo and the Node path, quoted', () => {
    expect(sh).toContain(`REPO=${shellQuote('/Users/x/my repo')}`);
    expect(sh).toContain(`NODE=${shellQuote(NODE)}`);
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
  });

  it('checks the port with 200/503, builds when needed, starts detached and opens via scripts/open.mjs', () => {
    expect(sh).toContain('${PORT:-4317}');
    expect(sh).toContain('/api/snapshot');
    expect(sh).toContain("--max-time 1");
    expect(sh).toMatch(/200\|503/);
    expect(sh).toContain('dist/server/main.js');
    expect(sh).toContain('dist/web/index.html');
    expect(sh).toContain('npm run build');
    expect(sh).toContain('nohup');
    expect(sh).toContain('server.pid');
    expect(sh).toContain('server.log');
    expect(sh).toContain('osascript');
    expect(sh).toContain('scripts/open.mjs');
    expect(sh).toContain('AI_MONITOR_STATE_DIR');
  });

  it('tries the baked Node first, then nvm\'s Node 22, then a v22 node on PATH, in that order', () => {
    const baked = sh.indexOf('is_node22 "$NODE"');
    const nvm = sh.indexOf('nvm which 22');
    const onPath = sh.indexOf('type -aP node');
    expect(baked).toBeGreaterThan(-1);
    expect(nvm).toBeGreaterThan(baked);
    expect(onPath).toBeGreaterThan(nvm);
    expect(sh).toContain('. "${NVM_DIR:-$HOME/.nvm}/nvm.sh"');
    expect(sh).toContain('v22.*');
  });

  it('alerts when Node 22 or the repo directory is gone, naming the log and the way out', () => {
    expect(sh).toContain('Node 22 hittades inte – kör `nvm install 22` och `npm run install-app` igen');
    expect(sh).toMatch(/Node 22 hittades inte[^\n]*Logg: '"\$LOG_FILE"/);
    expect(sh).toMatch(/\[\[ -d "\$REPO" \]\] \|\| fail/);
    expect(sh).toContain('finns inte längre');
    expect(sh).toContain('från repots nya plats');
  });

  it('waits against a real 15 s deadline, and only AI_MONITOR_DRY_OPEN=1 means dry run', () => {
    expect(sh).toContain('DEADLINE=$((SECONDS + 15))');
    expect(sh).toContain('(( SECONDS < DEADLINE ))');
    expect(sh).not.toContain('seq 1 60');
    expect(sh).toContain('"${AI_MONITOR_DRY_OPEN:-}" == 1');
  });

  it('has Swedish alerts only', () => {
    expect(sh).toContain('Servern svarade inte på port $PORT');
    expect(sh).toContain('npm run build misslyckades');
    expect(sh).toContain('kunde inte starta');
    expect(sh).not.toMatch(/did not answer|build failed|could not start|invalid PORT/i);
  });

  it('is valid bash', () => {
    const r = spawnSync('bash', ['-n'], { input: sh, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
  });

  it('never touches ~/.claude', () => {
    expect(sh).not.toMatch(/\.claude/);
  });

  it('refuses a non-numeric PORT instead of using it in a URL', () => {
    expect(sh).toMatch(/\^\[0-9\]\+\$/);
  });
});

describe('state paths and stop plan', () => {
  it('default to ~/Library, AI_MONITOR_STATE_DIR overrides both', () => {
    expect(statePaths({ env: {}, home: '/h' })).toEqual({
      stateDir: '/h/Library/Application Support/ai-monitor',
      pidFile: '/h/Library/Application Support/ai-monitor/server.pid',
      logFile: '/h/Library/Logs/ai-monitor/server.log',
    });
    expect(statePaths({ env: { AI_MONITOR_STATE_DIR: '/tmp/s' }, home: '/h' })).toEqual({
      stateDir: '/tmp/s', pidFile: '/tmp/s/server.pid', logFile: '/tmp/s/server.log',
    });
  });

  const ours = (pid: number) => `${NODE} dist/server/main.js`;
  it('no pid file: not running', () => {
    expect(planStop({ pidText: undefined, isAlive: () => true, commandOf: ours }).action).toBe('not-running');
  });
  it('garbage pid file: stale', () => {
    expect(planStop({ pidText: 'abc\n', isAlive: () => true, commandOf: ours }).action).toBe('stale');
  });
  it('dead pid: stale', () => {
    expect(planStop({ pidText: '123\n', isAlive: () => false, commandOf: ours }).action).toBe('stale');
  });
  it('live pid that is another program (pid reuse): stale, never killed', () => {
    const p = planStop({ pidText: '123\n', isAlive: () => true, commandOf: () => '/usr/bin/vim' });
    expect(p.action).toBe('stale');
  });
  it('live ai-monitor server: kill', () => {
    const p = planStop({ pidText: '123\n', isAlive: () => true, commandOf: ours });
    expect(p).toMatchObject({ action: 'kill', pid: 123 });
  });
});

describe('installBundle', () => {
  const dirs: string[] = [];
  let server: Server | undefined;
  afterEach(async () => {
    server?.close();
    server = undefined;
    await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });
  const tmp = async () => { const d = await mkdtemp(join(tmpdir(), 'ai-monitor-app-test-')); dirs.push(d); return d; };

  it('writes the bundle structure with an executable launcher, and replaces an existing bundle', async () => {
    const dest = await tmp();
    const app = await installBundle({ dest, repoDir: REPO, nodePath: process.execPath });
    expect(app).toBe(join(dest, BUNDLE_NAME));
    const mode = (await stat(join(app, 'Contents/MacOS/ai-monitor'))).mode & 0o777;
    expect(mode).toBe(0o755);
    expect((await stat(join(app, 'Contents/Resources/AppIcon.icns'))).size).toBeGreaterThan(1000);
    const pkg = JSON.parse(await readFile(join(REPO, 'package.json'), 'utf8'));
    expect(await readFile(join(app, 'Contents/Info.plist'), 'utf8')).toContain(`<string>${pkg.version}</string>`);
    const launcher = await readFile(join(app, 'Contents/MacOS/ai-monitor'), 'utf8');
    expect(launcher).toContain(shellQuote(REPO));
    expect(launcher).toContain(shellQuote(process.execPath));

    // idempotent: a stray file from the old bundle is gone afterwards
    await writeFile(join(app, 'Contents/stale.txt'), 'x');
    await installBundle({ dest, repoDir: REPO, nodePath: process.execPath });
    await expect(stat(join(app, 'Contents/stale.txt'))).rejects.toThrow();
  });

  it('the installed launcher leaves a running server alone and opens the window as a dry run', async () => {
    const dest = await tmp();
    const state = await tmp();
    server = createServer((req, res) => { res.writeHead(req.url === '/api/snapshot' ? 200 : 404).end('{}'); });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    const app = await installBundle({ dest, repoDir: REPO, nodePath: process.execPath });
    const out = await new Promise<{ status: number; stdout: string; stderr: string }>((res) => {
      execFile(join(app, 'Contents/MacOS/ai-monitor'), [], {
        env: { ...process.env, PORT: String(port), AI_MONITOR_STATE_DIR: state, AI_MONITOR_DRY_OPEN: '1' },
      }, (err, stdout, stderr) => res({ status: err ? Number((err as { code?: number }).code ?? 1) : 0, stdout, stderr }));
    });
    expect(out.status, out.stderr).toBe(0);
    expect(out.stdout).toContain('open -na Google Chrome');
    expect(out.stdout).toContain(`--app=http://127.0.0.1:${port}/`);
    // nothing was started, so no pid file
    await expect(stat(join(state, 'server.pid'))).rejects.toThrow();
  });

  it('falls back to another Node 22 when the baked path is gone', async () => {
    const dest = await tmp();
    const state = await tmp();
    server = createServer((_req, res) => { res.writeHead(200).end('{}'); });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    const app = await installBundle({ dest, repoDir: REPO, nodePath: '/nonexistent/v22.0.0/bin/node' });
    // async: the fake server lives in this process, so a blocking spawnSync would starve it
    const out = await new Promise<{ status: number; stdout: string; stderr: string }>((res) => {
      execFile(join(app, 'Contents/MacOS/ai-monitor'), [], {
        env: { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH}`, PORT: String(port), AI_MONITOR_STATE_DIR: state, AI_MONITOR_DRY_OPEN: '1' },
      }, (err, stdout, stderr) => res({ status: err ? Number((err as { code?: number }).code ?? 1) : 0, stdout, stderr }));
    });
    expect(out.status, out.stderr).toBe(0);
    expect(out.stdout).toContain(`--app=http://127.0.0.1:${port}/`);
  });

  it('fails with a message naming the log when no Node 22 exists, and when the repo directory is gone', async () => {
    const state = await tmp();
    const run = async (repoDir: string, nodePath: string, env: Record<string, string>) => {
      const file = join(await tmp(), 'launcher.sh');
      await writeFile(file, launcherScript({ repoDir, nodePath }), { mode: 0o755 });
      return spawnSync('/bin/bash', [file], { encoding: 'utf8', env: { HOME: await tmp(), PATH: '/usr/bin:/bin', AI_MONITOR_STATE_DIR: state, AI_MONITOR_DRY_OPEN: '1', PORT: '9', ...env } });
    };
    const noNode = await run(REPO, '/nonexistent/node', {});
    expect(noNode.status).toBe(1);
    expect(noNode.stderr).toContain('Node 22 hittades inte');
    expect(noNode.stderr).toContain(join(state, 'server.log'));
    const badPort = await run(REPO, process.execPath, { PORT: 'x; rm' });
    expect(badPort.status).toBe(1);
    expect(badPort.stderr).toContain('Ogiltigt PORT-värde');
    const noRepo = await run('/nonexistent/repo', process.execPath, {});
    expect(noRepo.status).toBe(1);
    expect(noRepo.stderr).toContain('/nonexistent/repo finns inte längre');
    expect(noRepo.stderr).toContain('npm run install-app');
  });

  it('bakes a spaced, non-ASCII repo path decoded (not percent-encoded), and the launcher can use it', async () => {
    const parent = await tmp();
    const repo = join(parent, 'my rëpo å');
    await mkdir(repo);
    await cp(join(REPO, 'scripts'), join(repo, 'scripts'), { recursive: true });
    await cp(join(REPO, 'assets'), join(repo, 'assets'), { recursive: true });
    await cp(join(REPO, 'package.json'), join(repo, 'package.json'));
    // what install-app.mjs does to find the repo: from the script's own URL
    const fromUrl = repoDirFrom(pathToFileURL(join(repo, 'scripts', 'install-app.mjs')).href);
    expect(fromUrl).toBe(repo);
    expect(repoDirFrom('file:///Users/x/my%20repo/scripts/install-app.mjs')).toBe('/Users/x/my repo');
    expect(repoDirFrom('file:///Users/x/%C3%A5%C3%A4%C3%B6/scripts/install-app.mjs')).toBe('/Users/x/åäö');

    const dest = await tmp();
    const state = await tmp();
    const app = await installBundle({ dest, repoDir: fromUrl, nodePath: process.execPath });
    const launcher = await readFile(join(app, 'Contents/MacOS/ai-monitor'), 'utf8');
    expect(launcher).toContain(`REPO=${shellQuote(repo)}`);
    expect(launcher).not.toContain('%20');
    server = createServer((_req, res) => { res.writeHead(200).end('{}'); });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    const out = await new Promise<{ status: number; stdout: string; stderr: string }>((res) => {
      execFile(join(app, 'Contents/MacOS/ai-monitor'), [], {
        env: { ...process.env, PORT: String(port), AI_MONITOR_STATE_DIR: state, AI_MONITOR_DRY_OPEN: '1' },
      }, (err, stdout, stderr) => res({ status: err ? Number((err as { code?: number }).code ?? 1) : 0, stdout, stderr }));
    });
    expect(out.status, out.stderr).toBe(0);
    expect(out.stderr).not.toContain('finns inte längre');
    expect(out.stdout).toContain(`--app=http://127.0.0.1:${port}/`);
  });

  it('refuses an empty dest, and never replaces something that is not an AI Monitor bundle', async () => {
    await expect(installBundle({ dest: '', repoDir: REPO, nodePath: process.execPath })).rejects.toThrow(/empty/);
    const out = spawnSync(process.execPath, [join(REPO, 'scripts/install-app.mjs'), '--dest='], { encoding: 'utf8' });
    expect(out.status).toBe(1);
    expect(out.stderr).toContain('--dest must not be empty');

    const dest = await tmp();
    // a foreign app with the same name
    const app = join(dest, BUNDLE_NAME);
    await mkdir(join(app, 'Contents'), { recursive: true });
    await writeFile(join(app, 'Contents/Info.plist'), infoPlist({ version: '1' }).replace('local.ai-monitor', 'com.example.other'));
    await writeFile(join(app, 'Contents/keep.txt'), 'x');
    await expect(installBundle({ dest, repoDir: REPO, nodePath: process.execPath })).rejects.toThrow(/not an AI Monitor bundle/);
    expect((await stat(join(app, 'Contents/keep.txt'))).isFile()).toBe(true);
    // a directory with that name and no Info.plist
    const dest2 = await tmp();
    await mkdir(join(dest2, BUNDLE_NAME), { recursive: true });
    await writeFile(join(dest2, BUNDLE_NAME, 'keep.txt'), 'x');
    await expect(installBundle({ dest: dest2, repoDir: REPO, nodePath: process.execPath })).rejects.toThrow(/no Info.plist/);
    expect((await stat(join(dest2, BUNDLE_NAME, 'keep.txt'))).isFile()).toBe(true);
  });

  it('refuses to install under Node older than 22', async () => {
    const dest = await tmp();
    await expect(installBundle({ dest, repoDir: REPO, nodePath: process.execPath, nodeVersion: 'v18.20.0' })).rejects.toThrow(/Node 22/);
  });
});

