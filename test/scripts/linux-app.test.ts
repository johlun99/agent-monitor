import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFile, spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { serverWrapperScript, shellQuote } from '../../scripts/app-bundle.mjs';
import {
  DESKTOP_FILE, OWNER_MARK, desktopEntry, desktopExecQuote, linuxLauncherScript, systemdExecQuote, systemdQuote, systemdUnit,
  unitName,
} from '../../scripts/linux-app.mjs';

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
