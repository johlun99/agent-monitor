import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { serverWrapperScript, shellQuote } from '../../scripts/app-bundle.mjs';
import {
  DESKTOP_FILE, OWNER_MARK, desktopEntry, desktopExecQuote, linuxLauncherScript, systemdExecQuote, systemdQuote, systemdUnit,
  installLinuxApp, planStopLinux, uninstallLinuxApp, unitName, unitState,
} from '../../scripts/linux-app.mjs';
import type { Exec } from '../../scripts/app-state.mjs';

const onLinux = process.platform === 'linux';

const REPO = resolve(import.meta.dirname, '../..');
const WRAPPER = '/home/x/.local/share/ai-monitor/bin/ai-monitor-server';
const LABEL = 'local.ai-monitor.test-unit';
const LAUNCHER_OPTS = {
  repoDir: '/home/x/my repo', nodePath: '/home/x/.local/share/mise/installs/node/22.1.0/bin/node', label: LABEL,
  unitPath: `/home/x/.config/systemd/user/${LABEL}.service`, port: 4317, logFile: '/home/x/.local/state/ai-monitor/server.log',
};
// every character the quoting must survive (not newlines), with $ in the forms systemd expands in ExecStart
const WEIRD = '/home/x/my "repo" 100% $HOME ${USER} $$ \\å \'q\' `b`;é/ai-monitor-server';
// the plan's odd repo path
const ODD_REPO = '/home/x/my "repo" 100% $HOME\\å';

/** The value of `key=` in a generated file (first match). */
const valueOf = (text: string, key: string) => text.split('\n').find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1);

/** Decodes one systemd double-quoted word: `\x` → x, `%%` → %, and in ExecStart (`exec`) `$$` → $. */
const decodeSystemdWord = (word: string, { exec = false } = {}) => {
  expect(word.startsWith('"') && word.endsWith('"')).toBe(true);
  let out = '';
  const body = word.slice(1, -1);
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '\\') out += body[++i];
    else if (c === '%') { expect(body[++i]).toBe('%'); out += '%'; }
    else if (c === '$' && exec) { expect(body[++i]).toBe('$'); out += '$'; }
    else { expect(c).not.toBe('"'); out += c; }
  }
  return out;
};

/** Decodes a .desktop Exec argument: string-level `\\` → `\` first, then the quoting (`\x` → x), then `%%` → %. */
const decodeDesktopArg = (arg: string) => {
  let str = '';
  for (let i = 0; i < arg.length; i++) {
    if (arg[i] === '\\') { expect(arg[i + 1]).toBe('\\'); str += '\\'; i++; } else str += arg[i];
  }
  expect(str.startsWith('"') && str.endsWith('"')).toBe(true);
  let out = '';
  const body = str.slice(1, -1);
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '\\') { expect('"`$\\').toContain(body[i + 1]); out += body[++i]; }
    else if (c === '%') { expect(body[++i]).toBe('%'); out += '%'; }
    else { expect('"`$').not.toContain(c); out += c; }
  }
  return out;
};

describe('names', () => {
  it('has the desktop file name, the owner mark and the unit name', () => {
    expect(DESKTOP_FILE).toBe('ai-monitor.desktop');
    expect(OWNER_MARK).toBe('X-AI-Monitor=1');
    expect(unitName('local.ai-monitor.server')).toBe('local.ai-monitor.server.service');
    expect(() => unitName('bad label')).toThrow(/invalid label/);
  });

  it('quotes for systemd and for a .desktop Exec', () => {
    expect(systemdQuote('a\\b"c%d')).toBe('"a\\\\b\\"c%%d"');
    expect(systemdQuote('a$b${C}$$')).toBe('"a$b${C}$$"');
    expect(systemdExecQuote('a\\b"c%d$e${F}$$')).toBe('"a\\\\b\\"c%%d$$e$${F}$$$$"');
    expect(desktopExecQuote('a"b`c$d\\e%f')).toBe('"a\\\\"b\\\\`c\\\\$d\\\\\\\\e%%f"');
  });
});

describe('systemd unit', () => {
  const unit = systemdUnit({ label: 'local.ai-monitor.server', wrapperPath: WRAPPER, port: 4317 });
  const lines = unit.split('\n');

  it('runs the wrapper with bash and sets the port and the unit name', () => {
    expect(lines).toContain('ExecStart=/bin/bash "/home/x/.local/share/ai-monitor/bin/ai-monitor-server"');
    expect(lines).toContain('Environment="PORT=4317"');
    expect(lines).toContain('Environment="AI_MONITOR_SYSTEMD_UNIT=local.ai-monitor.server.service"');
    expect(lines).toContain('Type=simple');
    expect(lines).toContain('Description=AI Monitor server');
    expect(lines).toContain(OWNER_MARK);
  });

  it('has the sections and lines in order, with no [Install] and no Restart=', () => {
    expect(unit).not.toContain('[Install]');
    expect(unit).not.toContain('Restart=');
    expect(lines).toContain('TimeoutStopSec=5');
    const at = (s: string) => lines.findIndex((l) => l.startsWith(s));
    const order = ['[Unit]', 'Description=', 'X-AI-Monitor=1', '# ', '[Service]', 'Type=', 'ExecStart=', 'Environment="PORT=', 'Environment="AI_MONITOR_SYSTEMD_UNIT='].map(at);
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(lines.find((l) => l.startsWith('#'))).toContain('install-app');
  });

  it('has CLAUDE_HOME only when it is set', () => {
    expect(unit).not.toContain('CLAUDE_HOME');
    const withHome = systemdUnit({ label: 'local.ai-monitor.server', wrapperPath: WRAPPER, port: 4317, claudeHome: '/tmp/c h' });
    expect(withHome.split('\n')).toContain('Environment="CLAUDE_HOME=/tmp/c h"');
  });

  it('rejects a bad port or label', () => {
    expect(() => systemdUnit({ label: 'x y', wrapperPath: WRAPPER, port: 4317 })).toThrow(/invalid label/);
    expect(() => systemdUnit({ label: LABEL, wrapperPath: WRAPPER, port: 0 })).toThrow(/invalid port/);
  });

  it('review focus 1: a wrapper path with odd characters decodes back exactly, in the unit and in the desktop entry', () => {
    const exec = valueOf(systemdUnit({ label: LABEL, wrapperPath: WEIRD, port: 4317 }), 'ExecStart')!;
    expect(exec.startsWith('/bin/bash ')).toBe(true);
    expect(decodeSystemdWord(exec.slice('/bin/bash '.length), { exec: true })).toBe(WEIRD);
    // Environment= gives $ no meaning: there it stays literal (no $$)
    const env = systemdUnit({ label: LABEL, wrapperPath: WEIRD, port: 4317, claudeHome: WEIRD }).split('\n').find((l) => l.startsWith('Environment="CLAUDE_HOME='))!;
    expect(env).not.toContain('$$$$');
    expect(decodeSystemdWord(env.slice('Environment='.length))).toBe(`CLAUDE_HOME=${WEIRD}`);
    const desktopExec = valueOf(desktopEntry({ launcherPath: WEIRD, iconPath: '/home/x/icon.png' }), 'Exec')!;
    expect(desktopExec.startsWith('/bin/bash ')).toBe(true);
    expect(decodeDesktopArg(desktopExec.slice('/bin/bash '.length))).toBe(WEIRD);
    // the Exec rules also cover $ and the backquote
    expect(decodeDesktopArg(desktopExecQuote('/a/$HOME/`x`'))).toBe('/a/$HOME/`x`');
  });

  const verifyOk = onLinux && spawnSync('systemd-analyze', ['--version']).status === 0;
  it.runIf(verifyOk)('passes `systemd-analyze verify --user`, also with an odd wrapper path', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ai-monitor-linux-unit-'));
    try {
      for (const sub of ['plain', 'my "repo" 100% $HOME ${USER} $$ \\å']) {
        const wrapperPath = join(dir, sub, 'ai-monitor-server');
        await mkdir(dirname(wrapperPath), { recursive: true });
        await writeFile(wrapperPath, serverWrapperScript({ repoDir: REPO, nodePath: process.execPath, mise: true, logFile: join(dir, 'server.log') }), { mode: 0o755 });
        const unitFile = join(dir, sub, `${LABEL}.service`);
        await writeFile(unitFile, systemdUnit({ label: LABEL, wrapperPath, port: 4317, claudeHome: '/tmp/ch' }));
        const r = spawnSync('systemd-analyze', ['verify', '--user', unitFile], { encoding: 'utf8' });
        expect(r.status, `${sub}: ${r.stdout}${r.stderr}`).toBe(0);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('desktop entry', () => {
  const entry = desktopEntry({ launcherPath: '/home/x/.local/share/ai-monitor/bin/ai-monitor', iconPath: '/home/x/.local/share/ai-monitor/ai-monitor.png' });
  const lines = entry.split('\n');

  it('has the keys from the brief', () => {
    expect(lines[0]).toBe('[Desktop Entry]');
    for (const l of ['Type=Application', 'Name=AI Monitor', 'Comment=Visar Claude Code-agenter som körs',
      'Exec=/bin/bash "/home/x/.local/share/ai-monitor/bin/ai-monitor"', 'Icon=/home/x/.local/share/ai-monitor/ai-monitor.png',
      'Terminal=false', 'Categories=Development;', 'X-AI-Monitor=1']) {
      expect(lines).toContain(l);
    }
  });
});

describe('server wrapper with the linux options', () => {
  const base = { repoDir: '/home/x/my repo', nodePath: LAUNCHER_OPTS.nodePath };

  it('appends to the log file before it execs the server', () => {
    const w = serverWrapperScript({ ...base, logFile: '/home/x/.local/state/ai-monitor/server.log' });
    expect(w).toContain(`exec >>${shellQuote('/home/x/.local/state/ai-monitor/server.log')} 2>&1`);
    expect(w.indexOf('exec >>')).toBeLessThan(w.indexOf('exec "$NODE"'));
    expect(w.split('\n')[3]).toBe(`mkdir -p "$(dirname ${shellQuote('/home/x/.local/state/ai-monitor/server.log')})"`);
  });

  it('tries mise only when asked, and passes bash -n', () => {
    expect(serverWrapperScript(base)).not.toContain('mise where');
    const w = serverWrapperScript({ ...base, mise: true, logFile: '/tmp/l og' });
    expect(w).toContain('mise where node@22');
    expect(spawnSync('bash', ['-n'], { input: w }).status).toBe(0);
  });

  it('with mise: tells the user to install Node 22 with mise (not nvm) and names systemd, not launchd', () => {
    const w = serverWrapperScript({ ...base, mise: true, logFile: '/tmp/l og' });
    expect(w).toContain("fail 'Node 22 hittades inte – kör `mise install node@22` och `npm run install-app` igen.'");
    expect(w).not.toContain('nvm install');
    expect(w.split('\n')[1]).toContain('run by systemd (user unit)');
    expect(w.split('\n')[1]).not.toContain('launchd');
  });
});

describe('linux launcher: the Node 22 hint', () => {
  it('names mise install node@22, not nvm, and keeps the log suffix', () => {
    const script = linuxLauncherScript(LAUNCHER_OPTS);
    expect(script).toContain("fail 'Node 22 hittades inte – kör `mise install node@22` och `npm run install-app` igen. Logg: '\"$LOG_FILE\"");
    expect(script).not.toContain('nvm install');
  });
});

describe('linux launcher script', () => {
  const script = linuxLauncherScript(LAUNCHER_OPTS);

  it('passes bash -n', () => {
    const r = spawnSync('bash', ['-n'], { input: script, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
  });

  it('launcher and wrapper with the odd repo path pass bash -n, and bash reads the baked path back exactly', () => {
    const launcher = linuxLauncherScript({ ...LAUNCHER_OPTS, repoDir: ODD_REPO });
    const wrapper = serverWrapperScript({ repoDir: ODD_REPO, nodePath: LAUNCHER_OPTS.nodePath, mise: true, logFile: `${ODD_REPO}/server.log` });
    for (const [name, text] of [['launcher', launcher], ['wrapper', wrapper]]) {
      const r = spawnSync('bash', ['-n'], { input: text, encoding: 'utf8' });
      expect(r.status, `${name}: ${r.stderr}`).toBe(0);
      expect(text).toContain(`REPO=${shellQuote(ODD_REPO)}`);
    }
    const echo = spawnSync('bash', ['-c', `REPO=${shellQuote(ODD_REPO)}; printf %s "$REPO"`], { encoding: 'utf8' });
    expect(echo.stdout).toBe(ODD_REPO);
  });

  it('uses GNU stat, systemctl --user, notify-send and mise, and nothing from macOS', () => {
    for (const s of ['stat -c %Y', 'systemctl --user start', 'systemctl --user restart "$UNIT"', 'notify-send', 'mise where node@22',
      `UNIT=${shellQuote(`${LABEL}.service`)}`, 'systemd ($UNIT)', 'systemctl --user daemon-reload']) {
      expect(script).toContain(s);
    }
    for (const s of ['launchctl', 'osascript', 'stat -f']) expect(script).not.toContain(s);
  });

  it('does not exec open.mjs: its failure goes to fail()', () => {
    expect(script).toContain('if ! OUT="$("$NODE" scripts/open.mjs 2>&1)"; then fail "$OUT"; fi; [[ -z "$OUT" ]] || echo "$OUT"');
    expect(script).not.toMatch(/^exec /m);
  });
});

describe.runIf(onLinux)('the linux launcher, run with fake tools', () => {
  const dirs: string[] = [];
  let server: Server | undefined;
  afterEach(async () => {
    server?.close();
    server = undefined;
    await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });
  const tmp = async () => { const d = await mkdtemp(join(tmpdir(), 'ai-monitor-linux-test-')); dirs.push(d); return d; };

  /** the build id of a repo's dist, as the server computes it (mtime of main.js in whole seconds) */
  const buildOf = (repo: string) => String(Math.floor(statSync(join(repo, 'dist/server/main.js')).mtimeMs / 1000));
  /** a healthy server: / and /api/snapshot answer 200, /api/health reports the build of `repo` */
  const listen = async (repo = REPO) => {
    server = createServer((req, res) => {
      if (req.url === '/api/health') return void res.writeHead(200).end(JSON.stringify({ build: buildOf(repo), polledAt: 1 }));
      res.writeHead(req.url === '/api/snapshot' || req.url === '/' ? 200 : 404).end('{}');
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    return (server.address() as { port: number }).port;
  };
  /** a broken server: /api/snapshot answers, `/` never does */
  const listenBroken = async () => {
    server = createServer((req, res) => { if (req.url === '/api/snapshot') res.writeHead(200).end('{}'); });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    return (server.address() as { port: number }).port;
  };
  /** a PATH directory with a fake `systemctl` that records its arguments, a fake browser, and optionally a fake `mise` */
  const fakeBin = async ({ mise }: { mise?: string } = {}) => {
    const bin = await tmp();
    const record = join(bin, 'calls.txt');
    await writeFile(join(bin, 'systemctl'), `#!/bin/bash\necho "$*" >> ${shellQuote(record)}\nexit 0\n`, { mode: 0o755 });
    await writeFile(join(bin, 'fake-browser'), '#!/bin/bash\nexit 0\n', { mode: 0o755 });
    if (mise) {
      await writeFile(join(bin, 'mise'), `#!/bin/bash\n[[ "$1 $2" == "where node@22" ]] && echo ${shellQuote(mise)}\n`, { mode: 0o755 });
    }
    return { bin, browser: join(bin, 'fake-browser'), calls: async () => (await readFile(record, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean) };
  };
  /** writes the launcher to a temp dir and runs it (async: the fake server lives in this process) */
  const run = async (o: Partial<typeof LAUNCHER_OPTS> & { port: number }, env: Record<string, string>) => {
    const logFile = join(await tmp(), 'server.log');
    const file = join(await tmp(), 'ai-monitor');
    await writeFile(file, linuxLauncherScript({ ...LAUNCHER_OPTS, repoDir: REPO, nodePath: process.execPath, unitPath: join(await tmp(), `${LABEL}.service`), logFile, ...o }), { mode: 0o755 });
    const home = await tmp();
    const out = await new Promise<{ status: number; stdout: string; stderr: string }>((res) => {
      execFile('/bin/bash', [file], { env: { HOME: home, AI_MONITOR_DRY_OPEN: '1', ...env } },
        (err, stdout, stderr) => res({ status: err ? Number((err as { code?: number }).code ?? 1) : 0, stdout, stderr }));
    });
    return { ...out, logFile };
  };

  it('1. leaves a healthy server of the right build alone (no systemctl) and prints the browser command as a dry run', async () => {
    const port = await listen();
    const fake = await fakeBin();
    const out = await run({ port }, { PATH: `${fake.bin}:${process.env.PATH}`, AI_MONITOR_BROWSER: fake.browser });
    expect(out.status, out.stderr).toBe(0);
    expect(await fake.calls()).toEqual([]);
    expect(out.stdout).toContain(fake.browser);
    expect(out.stdout).toContain(`--app=http://127.0.0.1:${port}/`);
  });

  it('2. restarts a server whose / never answers with `systemctl --user restart <unit>`', async () => {
    const port = await listenBroken();
    const fake = await fakeBin();
    server!.removeAllListeners('request');
    server!.on('request', (req, res) => {
      if (req.url === '/api/snapshot') return void res.writeHead(200).end('{}');
      if (req.url === '/api/health') return void res.writeHead(200).end(JSON.stringify({ build: buildOf(REPO) }));
      void fake.calls().then((c) => { if (c.includes(`--user restart ${LABEL}.service`)) res.writeHead(200).end('<html>'); });
    });
    const out = await run({ port }, { PATH: `${fake.bin}:${process.env.PATH}`, AI_MONITOR_BROWSER: fake.browser });
    expect(out.status, out.stderr).toBe(0);
    expect(await fake.calls()).toEqual([`--user restart ${LABEL}.service`]);
    expect(await readFile(out.logFile, 'utf8')).toMatch(/ ai-monitor: the server on port \d+ answers but \/ does not/);
  }, 30_000);

  it('3. with no server and no unit file: status 1 and "saknas" (nothing is started)', async () => {
    const repo = await tmp();
    await mkdir(join(repo, 'dist/server'), { recursive: true });
    await mkdir(join(repo, 'dist/web'), { recursive: true });
    await writeFile(join(repo, 'dist/server/main.js'), '');
    await writeFile(join(repo, 'dist/web/index.html'), '');
    const closed = await listen();
    server!.close();
    const fake = await fakeBin();
    const unitPath = join(await tmp(), `${LABEL}.service`);
    const out = await run({ port: closed, repoDir: repo, unitPath }, { PATH: `${fake.bin}:/usr/bin:/bin` });
    expect(out.status).toBe(1);
    expect(out.stderr).toContain('saknas');
    expect(out.stderr).toContain(unitPath);
    expect(out.stderr).toContain('npm run install-app');
    expect(await fake.calls()).toEqual([]);
  });

  it('3b. with no server but a unit file that is not loaded: daemon-reload (logged), then start', async () => {
    const closed = await listen();
    server!.close();
    const fake = await fakeBin();
    const unitPath = join(await tmp(), `${LABEL}.service`);
    await writeFile(unitPath, '');
    const out = await run({ port: closed, unitPath }, { PATH: `${fake.bin}:/usr/bin:/bin` });
    // the fake start brings up nothing, so the launcher gives up after its wait
    expect(out.status).toBe(1);
    expect(await fake.calls()).toEqual([`--user show -p LoadState --value ${LABEL}.service`, '--user daemon-reload', `--user start ${LABEL}.service`]);
    expect(await readFile(out.logFile, 'utf8')).toContain('daemon-reload');
  }, 30_000);

  it('4. review focus 3: the baked Node is gone, a fake mise gives Node 22, and the launcher gets past the Node step', async () => {
    const port = await listen();
    const fake = await fakeBin({ mise: dirname(dirname(process.execPath)) });
    const out = await run({ port, nodePath: '/nonexistent/v22.0.0/bin/node' }, { PATH: `${fake.bin}:/usr/bin:/bin`, AI_MONITOR_BROWSER: fake.browser });
    expect(out.status, out.stderr).toBe(0);
    expect(out.stderr).not.toContain('Node 22 hittades inte');
    expect(out.stdout).toContain(`--app=http://127.0.0.1:${port}/`);
  });

  it('5. review focus 4: no browser found means status 1 and a message naming AI_MONITOR_BROWSER', async () => {
    const port = await listen();
    const fake = await fakeBin();
    const out = await run({ port }, { PATH: `${fake.bin}:${process.env.PATH}`, AI_MONITOR_BROWSER: 'no-such-browser-xyz' });
    expect(out.status).toBe(1);
    expect(out.stderr).toContain('AI_MONITOR_BROWSER');
  });
});

describe('unitState and planStopLinux', () => {
  const showOut = (stdout: string, status = 0): Exec => () => ({ status, stdout, stderr: '' });
  const UNIT = unitName(LABEL);

  it('asks systemctl for the three properties', () => {
    const calls: string[][] = [];
    unitState({ unit: UNIT, exec: (c, a) => { calls.push([c, ...a]); return { status: 0, stdout: '', stderr: '' }; } });
    expect(calls).toEqual([['systemctl', '--user', 'show', '-p', 'LoadState', '-p', 'ActiveState', '-p', 'MainPID', UNIT]]);
  });

  it('not-found is neither loaded nor running; a failed call too', () => {
    expect(unitState({ unit: UNIT, exec: showOut('LoadState=not-found\nActiveState=inactive\nMainPID=0\n') })).toEqual({ loaded: false, running: false });
    expect(unitState({ unit: UNIT, exec: showOut('LoadState=loaded\nActiveState=active\nMainPID=7\n', 1) })).toEqual({ loaded: false, running: false });
  });

  it('loaded + active + pid; activating counts as running; idle has no pid', () => {
    expect(unitState({ unit: UNIT, exec: showOut('LoadState=loaded\nActiveState=active\nMainPID=4242\n') })).toEqual({ loaded: true, running: true, pid: 4242 });
    expect(unitState({ unit: UNIT, exec: showOut('LoadState=loaded\nActiveState=activating\nMainPID=0\n') })).toEqual({ loaded: true, running: true });
    expect(unitState({ unit: UNIT, exec: showOut('LoadState=loaded\nActiveState=inactive\nMainPID=0\n') })).toEqual({ loaded: true, running: false });
  });

  it('plans all four actions', () => {
    const plan = (stdout: string, unload = false) => planStopLinux({ unit: UNIT, unload, exec: showOut(stdout) });
    expect(plan('LoadState=not-found\nActiveState=inactive\nMainPID=0').action).toBe('not-loaded');
    expect(plan('LoadState=loaded\nActiveState=inactive\nMainPID=0').action).toBe('not-running');
    const stop = plan('LoadState=loaded\nActiveState=active\nMainPID=9');
    expect(stop.action).toBe('stop');
    expect(stop.command).toEqual(['systemctl', '--user', 'stop', UNIT]);
    const un = plan('LoadState=loaded\nActiveState=active\nMainPID=9', true);
    expect(un.action).toBe('unsupported');
    expect(un.message).toBe('--unload is macOS only: systemd reads the unit from its file; use npm run uninstall-app to remove it');
  });
});

describe('installLinuxApp and uninstallLinuxApp', () => {
  const dirs: string[] = [];
  afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))); });
  const tmp = async () => { const d = await mkdtemp(join(tmpdir(), 'ai-monitor-linux-inst-')); dirs.push(d); return d; };
  const IDLE = 'LoadState=loaded\nActiveState=inactive\nMainPID=0\n';
  const RUNNING = 'LoadState=loaded\nActiveState=active\nMainPID=4242\n';
  const fakeExec = (show = 'LoadState=not-found\n', failReload = false) => {
    const calls: string[] = [];
    const exec: Exec = (cmd, args) => {
      calls.push(`${cmd} ${args.join(' ')}`);
      if (args[1] === 'show') return { status: 0, stdout: show, stderr: '' };
      if (failReload && args[1] === 'daemon-reload') return { status: 1, stdout: '', stderr: 'no bus' };
      return { status: 0, stdout: '', stderr: '' };
    };
    return { exec, calls };
  };
  const setup = async () => {
    const root = await tmp();
    return {
      root, dataDir: join(root, 'data', 'ai-monitor'), unitDir: join(root, 'cfg', 'systemd', 'user'), applicationsDir: join(root, 'data', 'applications'),
      logFile: join(root, 'state', 'ai-monitor', 'server.log'), profileDir: join(root, 'data', 'ai-monitor', 'chrome-profile'),
    };
  };
  const opts = (d: Awaited<ReturnType<typeof setup>>, extra: object = {}) => ({
    repoDir: REPO, nodePath: '/home/x/.local/share/mise/installs/node/22.1.0/bin/node', nodeVersion: 'v22.1.0', dataDir: d.dataDir,
    unitDir: d.unitDir, applicationsDir: d.applicationsDir, label: LABEL, port: 4317, logFile: d.logFile, ...extra,
  });
  const mode = (p: string) => statSync(p).mode & 0o777;

  it('writes the five files (launcher and wrapper 755), then daemon-reload after the show', async () => {
    const d = await setup();
    const f = fakeExec();
    const logs: string[] = [];
    const desktop = await installLinuxApp(opts(d, { exec: f.exec, log: (m: string) => logs.push(m) }));
    expect(desktop).toBe(join(d.applicationsDir, DESKTOP_FILE));
    expect(f.calls).toEqual([`systemctl --user show -p LoadState -p ActiveState -p MainPID ${unitName(LABEL)}`, 'systemctl --user daemon-reload']);
    const launcher = join(d.dataDir, 'bin', 'ai-monitor-launch');
    const wrapper = join(d.dataDir, 'bin', 'ai-monitor-server');
    expect(mode(launcher)).toBe(0o755);
    expect(mode(wrapper)).toBe(0o755);
    expect(await readFile(join(d.dataDir, 'icon.svg'), 'utf8')).toBe(await readFile(join(REPO, 'assets', 'icon.svg'), 'utf8'));
    expect(await readFile(wrapper, 'utf8')).toContain('mise where node@22');
    expect(await readFile(wrapper, 'utf8')).toContain(d.logFile);
    const unit = await readFile(join(d.unitDir, unitName(LABEL)), 'utf8');
    expect(unit).toContain(OWNER_MARK);
    expect(unit).toContain(wrapper);
    const entry = await readFile(desktop, 'utf8');
    expect(entry).toContain(OWNER_MARK);
    expect(entry).toContain(launcher);
    expect(logs.join('\n')).not.toContain('stopped');
  });

  it('stops a running service before it writes anything, and logs it', async () => {
    const d = await setup();
    const f = fakeExec(RUNNING);
    const logs: string[] = [];
    await installLinuxApp(opts(d, { exec: f.exec, log: (m: string) => logs.push(m) }));
    expect(f.calls.map((c) => c.split(' ').slice(0, 3).join(' '))).toEqual(['systemctl --user show', 'systemctl --user stop', 'systemctl --user daemon-reload']);
    expect(logs.join('\n')).toContain('stopped');
  });

  it('a failed daemon-reload is logged and does not throw', async () => {
    const d = await setup();
    const logs: string[] = [];
    await installLinuxApp(opts(d, { exec: fakeExec(IDLE, true).exec, log: (m: string) => logs.push(m) }));
    expect(logs.join('\n')).toContain('daemon-reload');
    expect(logs.join('\n')).toContain('no bus');
    expect(existsSync(join(d.applicationsDir, DESKTOP_FILE))).toBe(true);
  });

  it('review focus 5: a foreign .desktop file stops the install and stays untouched', async () => {
    const d = await setup();
    await mkdir(d.applicationsDir, { recursive: true });
    const path = join(d.applicationsDir, DESKTOP_FILE);
    await writeFile(path, '[Desktop Entry]\nName=Mine\n');
    const f = fakeExec(RUNNING);
    await expect(installLinuxApp(opts(d, { exec: f.exec }))).rejects.toThrow(/not made by AI Monitor/);
    expect(await readFile(path, 'utf8')).toBe('[Desktop Entry]\nName=Mine\n');
    expect(f.calls).toEqual([]);
    expect(existsSync(join(d.dataDir, 'bin'))).toBe(false);
  });

  it('review focus 5: a foreign unit file stops the install and stays untouched', async () => {
    const d = await setup();
    await mkdir(d.unitDir, { recursive: true });
    const path = join(d.unitDir, unitName(LABEL));
    await writeFile(path, '[Service]\nExecStart=/bin/true\n');
    await expect(installLinuxApp(opts(d, { exec: fakeExec().exec }))).rejects.toThrow(/not made by AI Monitor/);
    expect(await readFile(path, 'utf8')).toBe('[Service]\nExecStart=/bin/true\n');
    expect(existsSync(join(d.applicationsDir, DESKTOP_FILE))).toBe(false);
  });

  it('reinstalling over our own files works', async () => {
    const d = await setup();
    await installLinuxApp(opts(d, { exec: fakeExec().exec }));
    await installLinuxApp(opts(d, { exec: fakeExec().exec, port: 4400 }));
    expect(await readFile(join(d.unitDir, unitName(LABEL)), 'utf8')).toContain('PORT=4400');
  });

  it('Node 26 is refused with a hint that names mise where node@22', async () => {
    const d = await setup();
    const f = fakeExec();
    await expect(installLinuxApp(opts(d, { exec: f.exec, nodeVersion: 'v26.0.0' }))).rejects.toThrow(/needs Node 22 but this is v26\.0\.0.*mise where node@22/);
    expect(f.calls).toEqual([]);
    expect(existsSync(d.dataDir)).toBe(false);
  });

  it('refuses to put anything under ~/.claude or the given CLAUDE_HOME, before it touches anything', async () => {
    const d = await setup();
    const home = join(d.root, 'home');
    const claude = join(home, '.claude');
    const ch = join(d.root, 'ch');
    const cases: [object, string][] = [
      [{ dataDir: join(claude, 'share', 'ai-monitor') }, `the data dir must not be under ${claude}`],
      [{ unitDir: join(claude, 'systemd', 'user') }, `the unit dir must not be under ${claude}`],
      [{ applicationsDir: claude }, `the applications dir must not be under ${claude}`],
      [{ dataDir: join(claude, '..x', 'ai-monitor') }, `the data dir must not be under ${claude}`],
      [{ logFile: join(claude, 'state', 'server.log') }, `the log must not be under ${claude}`],
      [{ dataDir: join(ch, 'ai-monitor'), claudeHome: ch }, `the data dir must not be under ${ch}`],
    ];
    for (const [extra, message] of cases) {
      const f = fakeExec();
      await expect(installLinuxApp(opts(d, { exec: f.exec, home, ...extra }))).rejects.toThrow(message);
      expect(f.calls).toEqual([]);
    }
    expect(existsSync(home)).toBe(false);
    expect(existsSync(d.dataDir)).toBe(false);
    // a sibling that only starts with ".claude" is fine
    await installLinuxApp(opts(d, { exec: fakeExec().exec, home, dataDir: join(home, '.claude-old', 'ai-monitor') }));
    expect(existsSync(join(home, '.claude-old', 'ai-monitor', 'bin', 'ai-monitor-launch'))).toBe(true);
  });

  it('uninstall removes the five files, keeps the log and the profile and names both', async () => {
    const d = await setup();
    await installLinuxApp(opts(d, { exec: fakeExec().exec }));
    await mkdir(join(d.dataDir, 'chrome-profile'), { recursive: true });
    await mkdir(join(d.dataDir, 'usage'), { recursive: true });
    await mkdir(join(d.logFile, '..'), { recursive: true });
    await writeFile(d.logFile, 'log');
    const f = fakeExec(RUNNING);
    const logs: string[] = [];
    await uninstallLinuxApp({ ...opts(d), exec: f.exec, log: (m: string) => logs.push(m), profileDir: d.profileDir, usageDir: '/home/x/usage-here' });
    expect(f.calls.map((c) => c.split(' ').slice(0, 3).join(' '))).toEqual(['systemctl --user show', 'systemctl --user stop', 'systemctl --user daemon-reload']);
    for (const p of [join(d.dataDir, 'bin'), join(d.dataDir, 'icon.svg'), join(d.unitDir, unitName(LABEL)), join(d.applicationsDir, DESKTOP_FILE)]) {
      expect(existsSync(p), p).toBe(false);
    }
    expect(existsSync(d.logFile)).toBe(true);
    expect(existsSync(d.profileDir)).toBe(true);
    expect(existsSync(join(d.dataDir, 'usage'))).toBe(true);
    const text = logs.join('\n');
    expect(text).toContain(d.logFile);
    expect(text).toContain(d.profileDir);
    expect(text).toContain('the usage data in /home/x/usage-here');
    expect(text).not.toContain(`usage data in ${d.dataDir} `);
  });

  it('uninstall removes only our own files from the data dir (e.g. --data-dir=~/.local keeps the real bin/)', async () => {
    const d = await setup();
    await installLinuxApp(opts(d, { exec: fakeExec().exec }));
    await writeFile(join(d.dataDir, 'bin', 'other-tool'), 'mine');
    await writeFile(join(d.dataDir, 'icon.svg'), '<svg>mine</svg>');
    const logs: string[] = [];
    await uninstallLinuxApp({ ...opts(d), exec: fakeExec().exec, log: (m: string) => logs.push(m), profileDir: d.profileDir });
    expect(await readFile(join(d.dataDir, 'bin', 'other-tool'), 'utf8')).toBe('mine');
    expect(existsSync(join(d.dataDir, 'bin', 'ai-monitor-launch'))).toBe(false);
    expect(existsSync(join(d.dataDir, 'bin', 'ai-monitor-server'))).toBe(false);
    expect(await readFile(join(d.dataDir, 'icon.svg'), 'utf8')).toBe('<svg>mine</svg>');
    expect(logs.join('\n')).toContain(`kept ${join(d.dataDir, 'icon.svg')}`);
  });

  it('uninstall works when nothing is installed', async () => {
    const d = await setup();
    const logs: string[] = [];
    await uninstallLinuxApp({ ...opts(d), exec: fakeExec().exec, log: (m: string) => logs.push(m), profileDir: d.profileDir });
    expect(logs.join('\n')).toContain('was not installed');
  });

  it('review focus 5: uninstall refuses a foreign file and removes nothing', async () => {
    const d = await setup();
    await installLinuxApp(opts(d, { exec: fakeExec().exec }));
    const path = join(d.applicationsDir, DESKTOP_FILE);
    await writeFile(path, '[Desktop Entry]\nName=Mine\n');
    await expect(uninstallLinuxApp({ ...opts(d), exec: fakeExec().exec, profileDir: d.profileDir })).rejects.toThrow(/not made by AI Monitor/);
    expect(await readFile(path, 'utf8')).toBe('[Desktop Entry]\nName=Mine\n');
    expect(existsSync(join(d.unitDir, unitName(LABEL)))).toBe(true);
    expect(existsSync(join(d.dataDir, 'bin'))).toBe(true);
  });
});

describe.runIf(onLinux)('install-app and uninstall-app, end to end (fake systemctl)', () => {
  const dirs: string[] = [];
  afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))); });
  const tmp = async () => { const d = await mkdtemp(join(tmpdir(), 'ai-monitor-linux-e2e-')); dirs.push(d); return d; };

  it('installs, then uninstalls, without touching the real home', async () => {
    const root = await tmp();
    const bin = join(root, 'bin');
    await mkdir(bin);
    const callsFile = join(root, 'calls');
    await writeFile(join(bin, 'systemctl'), `#!/bin/bash
echo "$*" >> ${shellQuote(callsFile)}
if [[ "$2" == show ]]; then echo LoadState=not-found; fi
exit 0
`, { mode: 0o755 });
    const node22 = spawnSync('mise', ['where', 'node@22'], { encoding: 'utf8' }).stdout.trim();
    const nodeBin = node22 ? join(node22, 'bin') : dirname(process.execPath);
    const free = await new Promise<number>((res) => {
      const s = createServer();
      s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); });
    });
    const home = join(root, 'home');
    await mkdir(home);
    const flags = [
      `--data-dir=${join(root, 'data')}`, `--unit-dir=${join(root, 'units')}`, `--applications-dir=${join(root, 'apps')}`, `--label=${LABEL}`,
    ];
    const env = {
      PATH: `${bin}:${nodeBin}:/usr/bin:/bin`, HOME: home,
      XDG_DATA_HOME: join(root, 'xdg-data'), XDG_STATE_HOME: join(root, 'xdg-state'), XDG_CONFIG_HOME: join(root, 'xdg-config'),
    };
    const realBefore = [join(homedir(), '.local/share/ai-monitor'), join(homedir(), '.local/state/ai-monitor'), join(homedir(), '.config/systemd/user', unitName(LABEL))].map(existsSync);
    const run = (script: string, extra: string[]) =>
      spawnSync('npm', ['run', script, '--silent', '--', ...flags, ...extra], { cwd: REPO, encoding: 'utf8', env });

    const inst = run('install-app', [`--port=${free}`]);
    expect(inst.status, inst.stderr).toBe(0);
    expect(existsSync(join(root, 'apps', DESKTOP_FILE))).toBe(true);
    expect(existsSync(join(root, 'units', unitName(LABEL)))).toBe(true);
    expect(existsSync(join(root, 'data', 'bin', 'ai-monitor-launch'))).toBe(true);
    expect(await readFile(join(root, 'units', unitName(LABEL)), 'utf8')).toContain(`PORT=${free}`);
    expect(await readFile(callsFile, 'utf8')).toContain('--user daemon-reload');

    const un = run('uninstall-app', []);
    expect(un.status, un.stderr).toBe(0);
    expect(existsSync(join(root, 'apps', DESKTOP_FILE))).toBe(false);
    expect(existsSync(join(root, 'units', unitName(LABEL)))).toBe(false);
    expect(existsSync(join(root, 'data', 'bin'))).toBe(false);

    const realAfter = [join(homedir(), '.local/share/ai-monitor'), join(homedir(), '.local/state/ai-monitor'), join(homedir(), '.config/systemd/user', unitName(LABEL))].map(existsSync);
    expect(realAfter).toEqual(realBefore);
    expect(existsSync(join(homedir(), '.config/systemd/user', unitName(LABEL)))).toBe(false);
  }, 60_000);
});
