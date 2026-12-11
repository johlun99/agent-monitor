import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFile, spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, rm, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  BUNDLE_NAME, DEFAULT_LABEL, infoPlist, repoDirFrom, installBundle, uninstallBundle, launcherScript, serverWrapperScript,
  launchAgentPlist, parseLabel, shellQuote,
} from '../../scripts/app-bundle.mjs';
import { planStop, statePaths, jobState, jobTarget } from '../../scripts/app-state.mjs';

const onMac = process.platform === 'darwin';

const REPO = resolve(import.meta.dirname, '../..');
const NODE = '/Users/x/.nvm/versions/node/v22.1.0/bin/node';
const LABEL = 'local.ai-monitor.test-unit';
const LAUNCHER_OPTS = { repoDir: '/Users/x/my repo', nodePath: NODE, label: LABEL, plistPath: `/Users/x/Library/LaunchAgents/${LABEL}.plist`, port: 4317, logFile: '/Users/x/Library/Logs/ai-monitor/server.log' };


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

  it('is a background-only app (LSUIElement true): a job it bootstraps survives it quitting, and there is no Dock icon while it starts', () => {
    expect(xml).toMatch(/<key>LSUIElement<\/key>\s*<true\/>/);
    if (process.platform !== 'darwin') return;
    const r = spawnSync('plutil', ['-extract', 'LSUIElement', 'raw', '-o', '-', '-'], { input: xml, encoding: 'utf8' });
    expect(r.stdout.trim()).toBe('true');
  });

  it('escapes the version and is valid plist XML', () => {
    expect(infoPlist({ version: '1<&>' })).toContain('1&lt;&amp;&gt;');
    if (process.platform !== 'darwin') return;
    const out = spawnSync('plutil', ['-lint', '-'], { input: xml, encoding: 'utf8' });
    expect(out.status, out.stdout + out.stderr).toBe(0);
  });
});

describe('launcher script', () => {
  const sh = launcherScript(LAUNCHER_OPTS);

  it('is a strict bash script', () => {
    expect(sh.startsWith('#!/bin/bash\n')).toBe(true);
    expect(sh).toContain('set -euo pipefail');
  });

  it('bakes in the repo, Node, label, plist, port and log, quoted', () => {
    expect(sh).toContain(`REPO=${shellQuote('/Users/x/my repo')}`);
    expect(sh).toContain(`NODE=${shellQuote(NODE)}`);
    expect(sh).toContain(`LABEL=${shellQuote(LABEL)}`);
    expect(sh).toContain(`PLIST=${shellQuote(LAUNCHER_OPTS.plistPath)}`);
    expect(sh).toContain(`LOG_FILE=${shellQuote(LAUNCHER_OPTS.logFile)}`);
    expect(sh).toMatch(/^PORT=4317$/m);
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
  });

  it('refuses a port that is not an integer in 1-65535 when generating', () => {
    expect(() => launcherScript({ ...LAUNCHER_OPTS, port: 'x; rm' as unknown as number })).toThrow(/port/i);
    expect(() => launcherScript({ ...LAUNCHER_OPTS, port: 0 })).toThrow(/port/i);
    expect(() => launcherScript({ ...LAUNCHER_OPTS, port: 70000 })).toThrow(/port/i);
  });

  it('checks the port with 200/503, builds when needed, asks launchd to start the server and opens via scripts/open.mjs', () => {
    expect(sh).toContain('/api/snapshot');
    expect(sh).toContain('--max-time 1');
    expect(sh).toMatch(/200\|503/);
    expect(sh).toContain('dist/server/main.js');
    expect(sh).toContain('dist/web/index.html');
    expect(sh).toContain('npm run build');
    expect(sh).toContain('osascript');
    expect(sh).toContain('scripts/open.mjs');
  });

  it('starts the server through launchd (print, bootstrap, kickstart on gui/$UID and the baked label), not itself', () => {
    expect(sh).toContain('launchctl print "gui/$UID/$LABEL"');
    expect(sh).toContain('launchctl bootstrap "gui/$UID" "$PLIST"');
    expect(sh).toContain('launchctl kickstart "gui/$UID/$LABEL"');
    expect(sh.indexOf('launchctl print')).toBeLessThan(sh.indexOf('launchctl bootstrap'));
    expect(sh.indexOf('launchctl bootstrap')).toBeLessThan(sh.indexOf('launchctl kickstart "gui/$UID/$LABEL"'));
    expect(sh).toMatch(/\[\[ -f "\$PLIST" \]\] \|\| fail/);
    expect(sh).not.toContain('nohup');
    expect(sh).not.toContain('disown');
    expect(sh).not.toMatch(/pid/i);
    expect(sh).not.toContain('AI_MONITOR_STATE_DIR');
    // no process of its own: nothing but node scripts/open.mjs is exec'ed, and node dist/server/main.js is never run here
    expect(sh).not.toMatch(/"\$NODE" dist\/server\/main\.js/);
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

  it('logs one line to the server log when it has to bootstrap the job itself, before it does', () => {
    const logLine = sh.indexOf('was not loaded in launchd');
    expect(logLine).toBeGreaterThan(-1);
    expect(sh.slice(sh.lastIndexOf('\n', logLine), sh.indexOf('\n', logLine))).toContain('>> "$LOG_FILE"');
    expect(logLine).toBeGreaterThan(sh.indexOf('launchctl print'));
    expect(logLine).toBeLessThan(sh.indexOf('launchctl bootstrap'));
  });

  it('alerts when Node 22, the repo directory or the LaunchAgent plist is gone, naming the log and the way out', () => {
    expect(sh).toContain('Node 22 hittades inte – kör `nvm install 22` och `npm run install-app` igen');
    expect(sh).toMatch(/Node 22 hittades inte[^\n]*Logg: '"\$LOG_FILE"/);
    expect(sh).toMatch(/\[\[ -d "\$REPO" \]\] \|\| fail/);
    expect(sh).toContain('finns inte längre');
    expect(sh).toContain('från repots nya plats');
    expect(sh).toContain('saknas – kör');
    expect(sh).toMatch(/saknas[^\n]*npm run install-app/);
  });

  it('waits against a real 15 s deadline, and only AI_MONITOR_DRY_OPEN=1 means dry run', () => {
    expect(sh).toContain('DEADLINE=$((SECONDS + 15))');
    expect(sh.match(/SECONDS \+ 15/g)).toHaveLength(1);
    expect(sh).toContain('(( SECONDS < DEADLINE ))');
    expect(sh).not.toContain('seq 1 60');
    expect(sh).toContain('"${AI_MONITOR_DRY_OPEN:-}" == 1');
  });

  it('builds a missing dist before it looks at the server (also when one is up), and logs that it does', () => {
    const build = sh.indexOf('npm run build >>');
    expect(build).toBeGreaterThan(-1);
    expect(build).toBeLessThan(sh.indexOf('\nif server_up; then'));
    const cond = sh.slice(sh.lastIndexOf('\nif [[', build), build);
    expect(cond).toContain('dist/server/main.js');
    expect(cond).toContain('dist/web/index.html');
    expect(cond).not.toContain('server_up');
  });

  it('probes GET / for 200 within PAGE_TIMEOUT_S=2, and kickstarts -k a server that is up but does not serve the page', () => {
    expect(sh).toContain('PAGE_TIMEOUT_S=2');
    expect(sh).toContain('--max-time "$PAGE_TIMEOUT_S" "http://127.0.0.1:$PORT/"');
    expect(sh).toMatch(/\[\[ "\$code" == 200 \]\]/);
    expect(sh).toContain('launchctl kickstart -k "gui/$UID/$LABEL"');
    const broken = sh.slice(sh.indexOf('if [[ -n "$WHY" ]]; then'), sh.indexOf('\nelse\n  [[ -f "$PLIST"'));
    // log line first, then kickstart -k, then the wait for the page; the alert names the log
    expect(broken.indexOf('>> "$LOG_FILE"')).toBeGreaterThan(-1);
    expect(broken.indexOf('>> "$LOG_FILE"')).toBeLessThan(broken.indexOf('launchctl kickstart -k "gui'));
    expect(broken.indexOf('launchctl kickstart -k "gui')).toBeLessThan(broken.indexOf('wait_for_page'));
    expect(broken).toMatch(/fail "[^"\n]*Se \$LOG_FILE"/);
    // when no server answers it waits for the page, not only for the server
    expect(sh.slice(sh.indexOf('\nelse\n  [[ -f "$PLIST"'))).toContain('wait_for_page || fail "Servern svarade inte på port $PORT');
  });

  it('compares the build on disk (mtime seconds of dist/server/main.js, after the build step) with /api/health, and restarts a server of another build', () => {
    expect(sh).toContain('BUILD_ID="$(stat -f %m dist/server/main.js)"');
    expect(sh.indexOf('BUILD_ID="$(stat')).toBeGreaterThan(sh.indexOf('npm run build >>'));
    expect(sh.indexOf('BUILD_ID="$(stat')).toBeLessThan(sh.indexOf('\nif server_up; then'));
    expect(sh).toContain('"http://127.0.0.1:$PORT/api/health"');
    const outdated = sh.slice(sh.indexOf('build_ok() {'), sh.indexOf('\ncd "$REPO"'));
    expect(outdated).toContain('--max-time "$PAGE_TIMEOUT_S"');
    const branch = sh.slice(sh.indexOf('\nif server_up; then'), sh.indexOf('\nelse\n  [[ -f "$PLIST"'));
    expect(branch).toContain('elif ! build_ok; then');
    // the same restart path (log line, kickstart -k, wait for the page) serves both reasons
    expect(branch.match(/launchctl kickstart -k "gui/g)).toHaveLength(1);
    expect(branch).toContain('wait_for_page');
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
});

describe('server wrapper script (what launchd runs)', () => {
  const sh = serverWrapperScript({ repoDir: '/Users/x/my repo', nodePath: NODE });
  const dirs: string[] = [];
  afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))); });
  const tmp = async () => { const d = await mkdtemp(join(tmpdir(), 'ai-monitor-wrap-test-')); dirs.push(d); return d; };

  it('is valid strict bash that cds to the repo and execs node dist/server/main.js', () => {
    expect(sh.startsWith('#!/bin/bash\n')).toBe(true);
    expect(sh).toContain('set -euo pipefail');
    expect(sh).toContain(`REPO=${shellQuote('/Users/x/my repo')}`);
    expect(sh).toContain(`NODE=${shellQuote(NODE)}`);
    expect(sh).toContain('cd "$REPO"');
    expect(sh).toContain('exec "$NODE" dist/server/main.js');
    expect(sh).not.toMatch(/\.claude/);
    const r = spawnSync('bash', ['-n'], { input: sh, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
  });

  it('tries the baked Node first, then nvm\'s Node 22, then a v22 node on PATH, in that order', () => {
    const baked = sh.indexOf('is_node22 "$NODE"');
    const nvm = sh.indexOf('nvm which 22');
    const onPath = sh.indexOf('type -aP node');
    expect(baked).toBeGreaterThan(-1);
    expect(nvm).toBeGreaterThan(baked);
    expect(onPath).toBeGreaterThan(nvm);
    expect(sh).toContain('. "${NVM_DIR:-$HOME/.nvm}/nvm.sh"');
  });

  it('puts Node\'s directory first on PATH, like the launcher (launchd gives a minimal PATH)', async () => {
    expect(sh).toContain('PATH="$(dirname "$NODE"):$PATH"');
    expect(sh.indexOf('PATH="$(dirname')).toBeLessThan(sh.indexOf('exec "$NODE"'));
    const repo = await tmp();
    await mkdir(join(repo, 'dist/server'), { recursive: true });
    await writeFile(join(repo, 'dist/server/main.js'), 'console.log("PATH=" + process.env.PATH);\n');
    const r = await run({ repoDir: repo, nodePath: process.execPath }, {});
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe(`PATH=${dirname(process.execPath)}:/usr/bin:/bin`);
  });

  const run = async (opts: { repoDir: string; nodePath: string }, env: Record<string, string>) => {
    const file = join(await tmp(), 'wrapper.sh');
    await writeFile(file, serverWrapperScript(opts), { mode: 0o755 });
    return spawnSync('/bin/bash', [file], { encoding: 'utf8', env: { HOME: await tmp(), PATH: '/usr/bin:/bin', ...env } });
  };

  it('writes a Swedish error to stderr and exits 1 when no Node 22 is found', async () => {
    const r = await run({ repoDir: REPO, nodePath: '/nonexistent/node' }, {});
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('Node 22 hittades inte');
    expect(r.stderr).toContain('npm run install-app');
    expect(r.stdout).toBe('');
  });

  it('writes a Swedish error to stderr and exits 1 when the repo directory is gone', async () => {
    const r = await run({ repoDir: '/nonexistent/repo', nodePath: process.execPath }, {});
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('/nonexistent/repo finns inte längre');
  });

  it('runs dist/server/main.js from the repo with the environment it was given', async () => {
    const repo = join(await tmp(), 'rëpo å');
    await mkdir(join(repo, 'dist/server'), { recursive: true });
    await writeFile(join(repo, 'dist/server/main.js'), 'console.log("hello port=" + process.env.PORT + " cwd=" + process.cwd());\n');
    const r = await run({ repoDir: repo, nodePath: process.execPath }, { PORT: '4999' });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('hello port=4999');
    expect(r.stdout).toContain('rëpo å');
  });
});

describe('LaunchAgent plist', () => {
  const opts = {
    label: LABEL, wrapperPath: '/Applications/AI Monitor.app/Contents/MacOS/ai-monitor-server', repoDir: '/Users/x/my repo',
    logFile: '/Users/x/Library/Logs/ai-monitor/server.log', port: 4317,
  };
  const toJson = (xml: string) => {
    const r = spawnSync('plutil', ['-convert', 'json', '-o', '-', '-'], { input: xml, encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    return JSON.parse(r.stdout) as Record<string, unknown>;
  };

  it('has the keys and values from the brief, RunAtLoad false and no KeepAlive', () => {
    if (!onMac) return; // needs plutil
    const xml = launchAgentPlist(opts);
    expect(toJson(xml)).toEqual({
      Label: LABEL,
      ProgramArguments: ['/bin/bash', opts.wrapperPath],
      WorkingDirectory: opts.repoDir,
      StandardOutPath: opts.logFile,
      StandardErrorPath: opts.logFile,
      EnvironmentVariables: { PORT: '4317', AI_MONITOR_LAUNCHD_LABEL: LABEL },
      RunAtLoad: false,
    });
    expect(xml).not.toContain('KeepAlive');
  });

  it('passes its own label to the server (so that it can ask launchd to restart it), XML-escaped, still without KeepAlive', () => {
    const xml = launchAgentPlist(opts);
    expect(xml).toMatch(/<key>AI_MONITOR_LAUNCHD_LABEL<\/key>\s*<string>local\.ai-monitor\.test-unit<\/string>/);
    expect(xml).toMatch(/<key>RunAtLoad<\/key>\s*<false\/>/);
    expect(xml).not.toContain('KeepAlive');
    expect(() => launchAgentPlist({ ...opts, label: 'a<b' })).toThrow(/label/);
  });

  it('is valid plist XML', () => {
    if (process.platform !== 'darwin') return;
    const r = spawnSync('plutil', ['-lint', '-'], { input: launchAgentPlist(opts), encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
  });

  it('escapes paths with &, <, > and spaces and å', () => {
    const weird = '/Users/x/A & B <c> å/Library/Logs/s.log';
    const xml = launchAgentPlist({ ...opts, repoDir: '/Users/x/R&D <x> å', logFile: weird, wrapperPath: '/Apps/A&B <i> å.app/ai-monitor-server' });
    expect(xml).toContain('A &amp; B &lt;c&gt; å');
    if (!onMac) return; // the rest needs plutil
    const json = toJson(xml);
    expect(json.StandardOutPath).toBe(weird);
    expect(json.WorkingDirectory).toBe('/Users/x/R&D <x> å');
    expect(json.ProgramArguments).toEqual(['/bin/bash', '/Apps/A&B <i> å.app/ai-monitor-server']);
  });

  it('can carry CLAUDE_HOME for a test install, and nothing else but PORT', () => {
    if (!onMac) return; // needs plutil
    const json = toJson(launchAgentPlist({ ...opts, claudeHome: '/tmp/ch' }));
    expect(json.EnvironmentVariables).toEqual({ PORT: '4317', AI_MONITOR_LAUNCHD_LABEL: LABEL, CLAUDE_HOME: '/tmp/ch' });
  });

  it('has the real label as the default', () => {
    expect(DEFAULT_LABEL).toBe('local.ai-monitor.server');
  });
});

type Exec = (cmd: string, args: string[]) => { status: number; stdout: string; stderr: string };
const RUNNING = 'gui/501/x = {\n\tstate = running\n\tpid = 4242\n\tlast exit code = (never exited)\n}\n';
const IDLE = 'gui/501/x = {\n\tstate = not running\n\tlast exit code = 0\n}\n';
/** an exec fake that answers `launchctl print` with the given text (or "not found") and records every call */
const fakeLaunchctl = (printOut: string | undefined) => {
  const calls: string[][] = [];
  const exec: Exec = (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args[0] === 'print') return printOut === undefined ? { status: 113, stdout: '', stderr: 'Could not find service' } : { status: 0, stdout: printOut, stderr: '' };
    return { status: 0, stdout: '', stderr: '' };
  };
  return { exec, calls };
};

describe('state paths and stop plan', () => {
  it('default to ~/Library, AI_MONITOR_STATE_DIR overrides both', () => {
    expect(statePaths({ env: {}, home: '/h', platform: 'darwin' })).toEqual({
      stateDir: '/h/Library/Application Support/ai-monitor',
      pidFile: '/h/Library/Application Support/ai-monitor/server.pid',
      logFile: '/h/Library/Logs/ai-monitor/server.log',
    });
    expect(statePaths({ env: { AI_MONITOR_STATE_DIR: '/tmp/s' }, home: '/h' })).toEqual({
      stateDir: '/tmp/s', pidFile: '/tmp/s/server.pid', logFile: '/tmp/s/server.log',
    });
  });

  it('jobTarget is gui/<uid>/<label>', () => {
    expect(jobTarget({ label: LABEL, uid: 501 })).toBe(`gui/501/${LABEL}`);
  });

  it('jobState reads `launchctl print`: not loaded, loaded and idle, running with a pid', () => {
    expect(jobState({ label: LABEL, uid: 501, exec: fakeLaunchctl(undefined).exec })).toEqual({ loaded: false, running: false });
    expect(jobState({ label: LABEL, uid: 501, exec: fakeLaunchctl(IDLE).exec })).toEqual({ loaded: true, running: false });
    expect(jobState({ label: LABEL, uid: 501, exec: fakeLaunchctl(RUNNING).exec })).toEqual({ loaded: true, running: true, pid: 4242 });
  });

  it('not loaded: nothing to stop, and says that a server from `npm start` is stopped with Ctrl-C', () => {
    const { exec, calls } = fakeLaunchctl(undefined);
    const p = planStop({ label: LABEL, uid: 501, exec });
    expect(p.action).toBe('not-loaded');
    expect(p.command).toBeUndefined();
    expect(p.message).toContain('not running via the app');
    expect(p.message).toContain('npm start');
    expect(p.message).toContain('Ctrl-C');
    expect(calls).toEqual([['launchctl', 'print', `gui/501/${LABEL}`]]);
  });

  it('loaded but not running: nothing to stop', () => {
    const p = planStop({ label: LABEL, uid: 501, exec: fakeLaunchctl(IDLE).exec });
    expect(p.action).toBe('not-running');
    expect(p.command).toBeUndefined();
    expect(p.message).toContain('Ctrl-C');
  });

  it('running: SIGTERM to the job (launchctl kill), naming the pid', () => {
    const p = planStop({ label: LABEL, uid: 501, exec: fakeLaunchctl(RUNNING).exec });
    expect(p).toMatchObject({ action: 'kill', pid: 4242, command: ['launchctl', 'kill', 'SIGTERM', `gui/501/${LABEL}`] });
    expect(p.message).toContain('4242');
  });

  it('--unload: bootout when loaded (even when idle), nothing when not loaded', () => {
    for (const out of [RUNNING, IDLE]) {
      const p = planStop({ label: LABEL, uid: 501, unload: true, exec: fakeLaunchctl(out).exec });
      expect(p).toMatchObject({ action: 'bootout', command: ['launchctl', 'bootout', `gui/501/${LABEL}`] });
    }
    expect(planStop({ label: LABEL, uid: 501, unload: true, exec: fakeLaunchctl(undefined).exec }).action).toBe('not-loaded');
  });

  it('planning only reads: it never runs kill or bootout itself', () => {
    const { exec, calls } = fakeLaunchctl(RUNNING);
    planStop({ label: LABEL, uid: 501, exec });
    planStop({ label: LABEL, uid: 501, unload: true, exec });
    expect(calls.every((c) => c[1] === 'print')).toBe(true);
  });
});

describe('installBundle and uninstallBundle', () => {
  const dirs: string[] = [];
  let server: Server | undefined;
  afterEach(async () => {
    server?.close();
    server = undefined;
    await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });
  const tmp = async () => { const d = await mkdtemp(join(tmpdir(), 'ai-monitor-app-test-')); dirs.push(d); return d; };
  /** a complete, isolated set of install options (temp dest, temp LaunchAgents dir, test label, fake launchctl) */
  const setup = async (printOut?: string) => {
    const dest = await tmp();
    const launchAgentsDir = await tmp();
    const logDir = await tmp();
    const fake = fakeLaunchctl(printOut);
    const messages: string[] = [];
    const base = {
      dest, launchAgentsDir, repoDir: REPO, nodePath: process.execPath, label: LABEL, port: 4317, uid: 501,
      logFile: join(logDir, 'server.log'), exec: fake.exec, log: (m: string) => messages.push(m),
    };
    return { ...base, fake, messages, plist: join(launchAgentsDir, `${LABEL}.plist`) };
  };
  const opts = (o: Awaited<ReturnType<typeof setup>>) => {
    const { fake, messages, plist, ...rest } = o;
    void fake; void messages; void plist;
    return rest;
  };

  /** runs the installed launcher against whatever listens on `port`; async, the fake server lives in this process */
  const runLauncher = (app: string, env: Record<string, string>) =>
    new Promise<{ status: number; stdout: string; stderr: string }>((res) => {
      execFile(join(app, 'Contents/MacOS/ai-monitor'), [], { env: { ...process.env, AI_MONITOR_DRY_OPEN: '1', ...env } },
        (err, stdout, stderr) => res({ status: err ? Number((err as { code?: number }).code ?? 1) : 0, stdout, stderr }));
    });
  /** the build id of a repo's dist, as the server computes it (mtime of main.js in whole seconds) */
  const buildOf = (repo: string) => String(Math.floor(statSync(join(repo, 'dist/server/main.js')).mtimeMs / 1000));
  /** a healthy server: /api/snapshot and / answer 200, /api/health reports the build of `repo`'s dist (read per request) or `health` */
  const listen = async (repo = REPO, health: 'match' | 'none' | 'other' = 'match') => {
    server = createServer((req, res) => {
      if (req.url === '/api/health') {
        if (health === 'none') return void res.writeHead(404).end('Not found');
        return void res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ build: health === 'match' ? buildOf(repo) : '1', polledAt: 1 }));
      }
      res.writeHead(req.url === '/api/snapshot' || req.url === '/' ? 200 : 404).end('{}');
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    return (server.address() as { port: number }).port;
  };
  /** a broken server: /api/snapshot answers 200 from memory, but `/` never answers (like a hung filesystem) */
  const listenBroken = async () => {
    server = createServer((req, res) => { if (req.url === '/api/snapshot') res.writeHead(200).end('{}'); });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    return (server.address() as { port: number }).port;
  };
  /** a directory for PATH with a fake `launchctl` that records its arguments; with `healSocket` it also makes `/` answer after a kickstart */
  const fakeLaunchctlBin = async (script = '') => {
    const bin = await tmp();
    const record = join(bin, 'calls.txt');
    await writeFile(join(bin, 'launchctl'), `#!/bin/bash\necho "$*" >> ${shellQuote(record)}\n${script}\nexit 0\n`, { mode: 0o755 });
    return { bin, calls: async () => (await readFile(record, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean) };
  };

  it('writes the bundle (launcher and server wrapper both 755) and the LaunchAgent plist, and replaces an existing bundle', async () => {
    const o = await setup();
    const app = await installBundle(opts(o));
    expect(app).toBe(join(o.dest, BUNDLE_NAME));
    expect((await stat(join(app, 'Contents/MacOS/ai-monitor'))).mode & 0o777).toBe(0o755);
    expect((await stat(join(app, 'Contents/MacOS/ai-monitor-server'))).mode & 0o777).toBe(0o755);
    expect((await stat(join(app, 'Contents/Resources/AppIcon.icns'))).size).toBeGreaterThan(1000);
    const pkg = JSON.parse(await readFile(join(REPO, 'package.json'), 'utf8'));
    expect(await readFile(join(app, 'Contents/Info.plist'), 'utf8')).toContain(`<string>${pkg.version}</string>`);
    const launcher = await readFile(join(app, 'Contents/MacOS/ai-monitor'), 'utf8');
    expect(launcher).toContain(shellQuote(REPO));
    expect(launcher).toContain(shellQuote(process.execPath));
    expect(launcher).toContain(`LABEL=${shellQuote(LABEL)}`);
    expect(launcher).toContain(`PLIST=${shellQuote(o.plist)}`);
    const wrapper = await readFile(join(app, 'Contents/MacOS/ai-monitor-server'), 'utf8');
    expect(wrapper).toContain(shellQuote(REPO));
    expect(wrapper).toContain('exec "$NODE" dist/server/main.js');

    // idempotent: a stray file from the old bundle is gone afterwards
    await writeFile(join(app, 'Contents/stale.txt'), 'x');
    await installBundle(opts(o));
    await expect(stat(join(app, 'Contents/stale.txt'))).rejects.toThrow();

    if (!onMac) return; // the rest needs plutil
    const lint = spawnSync('plutil', ['-lint', o.plist], { encoding: 'utf8' });
    expect(lint.status, lint.stdout + lint.stderr).toBe(0);
    const plist = JSON.parse(spawnSync('plutil', ['-convert', 'json', '-o', '-', o.plist], { encoding: 'utf8' }).stdout);
    expect(plist).toMatchObject({
      Label: LABEL, ProgramArguments: ['/bin/bash', join(app, 'Contents/MacOS/ai-monitor-server')], WorkingDirectory: REPO,
      StandardOutPath: o.logFile, StandardErrorPath: o.logFile, EnvironmentVariables: { PORT: '4317', AI_MONITOR_LAUNCHD_LABEL: LABEL }, RunAtLoad: false,
    });
    expect(plist.KeepAlive).toBeUndefined();
  });

  it('loads the job into launchd itself (macOS unloads a job that the app bootstrapped when the app quits), without stopping anything', async () => {
    const o = await setup(undefined);
    await installBundle(opts(o));
    expect(o.fake.calls).toEqual([['launchctl', 'print', `gui/501/${LABEL}`], ['launchctl', 'bootstrap', 'gui/501', o.plist]]);
    expect(o.messages.join('\n')).not.toMatch(/stopped/i);
    expect(o.messages.join('\n')).toContain('not started');
  });

  it('a failing bootstrap is reported but does not fail the install (the launcher retries)', async () => {
    const o = await setup(undefined);
    const exec: Exec = (cmd, args) => (args[0] === 'bootstrap' ? { status: 5, stdout: '', stderr: 'Bootstrap failed: 5: Input/output error\n' } : o.fake.exec(cmd, args));
    await expect(installBundle({ ...opts(o), exec })).resolves.toContain(BUNDLE_NAME);
    expect(o.messages.join('\n')).toContain('could not load');
    expect(o.messages.join('\n')).toContain('Input/output error');
  });

  it('boots out a loaded job first so that a changed plist applies, and says so', async () => {
    const o = await setup(RUNNING);
    await installBundle(opts(o));
    expect(o.fake.calls.map((c) => c.slice(0, 2))).toEqual([['launchctl', 'print'], ['launchctl', 'bootout'], ['launchctl', 'bootstrap']]);
    expect(o.fake.calls[1]).toEqual(['launchctl', 'bootout', `gui/501/${LABEL}`]);
    expect(o.messages.join('\n')).toContain('the server was stopped');
    expect(o.messages.join('\n')).toContain('next app start');
  });

  it('removes an old server.pid from T13 (next to the log dir default, via legacyPidFile)', async () => {
    const o = await setup();
    const legacyPidFile = join(await tmp(), 'server.pid');
    await writeFile(legacyPidFile, '123\n');
    await installBundle({ ...opts(o), legacyPidFile });
    await expect(stat(legacyPidFile)).rejects.toThrow();
  });

  it('bakes the port and an optional CLAUDE_HOME consistently into launcher and plist', async () => {
    const o = await setup();
    const app = await installBundle({ ...opts(o), port: 52111, claudeHome: '/tmp/ch' });
    expect(await readFile(join(app, 'Contents/MacOS/ai-monitor'), 'utf8')).toMatch(/^PORT=52111$/m);
    if (!onMac) return; // the rest needs plutil
    const plist = JSON.parse(spawnSync('plutil', ['-convert', 'json', '-o', '-', o.plist], { encoding: 'utf8' }).stdout);
    expect(plist.EnvironmentVariables).toEqual({ PORT: '52111', AI_MONITOR_LAUNCHD_LABEL: LABEL, CLAUDE_HOME: '/tmp/ch' });
  });

  it.runIf(onMac)('the installed launcher leaves a running server alone, runs no launchctl and opens the window as a dry run', async () => {
    const o = await setup();
    const port = await listen();
    const app = await installBundle({ ...opts(o), port });
    const out = await runLauncher(app, {});
    expect(out.status, out.stderr).toBe(0);
    expect(out.stdout).toContain('open -na Google Chrome');
    expect(out.stdout).toContain(`--app=http://127.0.0.1:${port}/`);
    // the label is a unique test one and was never bootstrapped
    const print = spawnSync('launchctl', ['print', `gui/${process.getuid!()}/${LABEL}`], { encoding: 'utf8' });
    expect(print.status).not.toBe(0);
  });

  it.runIf(onMac)('a server whose / never answers (but /api/snapshot does) is restarted: the launcher calls `launchctl kickstart -k gui/<uid>/<label>` and waits for the page', async () => {
    const o = await setup();
    const port = await listenBroken();
    const app = await installBundle({ ...opts(o), port });
    const fake = await fakeLaunchctlBin();
    // after the kickstart the "restarted server" serves / : the fake does it by swapping the handler
    server!.removeAllListeners('request');
    server!.on('request', (req, res) => {
      if (req.url === '/api/snapshot') return void res.writeHead(200).end('{}');
      void fake.calls().then((c) => { if (c.some((l) => l.startsWith('kickstart -k'))) res.writeHead(200).end('<html>'); });
    });
    const out = await runLauncher(app, { PATH: `${fake.bin}:${process.env.PATH}` });
    expect(out.status, out.stderr).toBe(0);
    expect(await fake.calls()).toEqual([`kickstart -k gui/${process.getuid!()}/${LABEL}`]);
    expect(await readFile(o.logFile, 'utf8')).toMatch(/ ai-monitor: the server on port \d+ answers but \/ does not/);
    expect(out.stdout).toContain(`--app=http://127.0.0.1:${port}/`);
  }, 30_000);

  it.runIf(onMac)('a server that is still broken after the kickstart makes the launcher alert with the log path (dry run: stderr) and exit 1', async () => {
    const o = await setup();
    const port = await listenBroken();
    const app = await installBundle({ ...opts(o), port });
    const fake = await fakeLaunchctlBin();
    const started = Date.now();
    const out = await runLauncher(app, { PATH: `${fake.bin}:${process.env.PATH}` });
    expect(out.status).toBe(1);
    expect(out.stderr).toContain('visar ingen sida');
    expect(out.stderr).toContain(o.logFile);
    expect(Date.now() - started).toBeLessThan(25_000);
    expect(await fake.calls()).toEqual([`kickstart -k gui/${process.getuid!()}/${LABEL}`]);
  }, 40_000);

  it.runIf(onMac)('does not kickstart a healthy server', async () => {
    const o = await setup();
    const port = await listen();
    const app = await installBundle({ ...opts(o), port });
    const fake = await fakeLaunchctlBin();
    const out = await runLauncher(app, { PATH: `${fake.bin}:${process.env.PATH}` });
    expect(out.status, out.stderr).toBe(0);
    expect(await fake.calls()).toEqual([]);
  });

  it.runIf(onMac)('a server without /api/health (an old one) or of another build is restarted with `kickstart -k`, logged, before the window opens', async () => {
    for (const health of ['none', 'other'] as const) {
      const o = await setup();
      const port = await listen(REPO, health);
      const app = await installBundle({ ...opts(o), port });
      const fake = await fakeLaunchctlBin();
      const out = await runLauncher(app, { PATH: `${fake.bin}:${process.env.PATH}` });
      expect(out.status, `${health}: ${out.stderr}`).toBe(0);
      expect(await fake.calls(), health).toEqual([`kickstart -k gui/${process.getuid!()}/${LABEL}`]);
      expect(await readFile(o.logFile, 'utf8'), health).toMatch(/ ai-monitor: the server on port \d+ runs another build than dist\/server\/main\.js \(\d+\) or has no \/api\/health; the app asks launchd to restart/);
      expect(out.stdout).toContain(`--app=http://127.0.0.1:${port}/`);
      server!.close();
    }
  }, 30_000);

  it.runIf(onMac)('a server that reports the matching build is left alone (no launchctl call)', async () => {
    const o = await setup();
    const port = await listen(REPO, 'match');
    const app = await installBundle({ ...opts(o), port });
    const fake = await fakeLaunchctlBin();
    const out = await runLauncher(app, { PATH: `${fake.bin}:${process.env.PATH}` });
    expect(out.status, out.stderr).toBe(0);
    expect(await fake.calls()).toEqual([]);
  });

  it.runIf(onMac)('builds a missing dist even when a server is up (npm run build, output in the log)', async () => {
    const o = await setup();
    const repo = await tmp();
    const port = await listen(repo);   // reports the build id of this repo's dist/server/main.js, which the fake build creates
    await cp(join(REPO, 'scripts'), join(repo, 'scripts'), { recursive: true });
    await writeFile(join(repo, 'package.json'), JSON.stringify({ name: 'x', version: '1.0.0', scripts: { build: 'echo fake-build-ran && mkdir -p dist/server dist/web && touch dist/server/main.js dist/web/index.html' } }));
    await mkdir(join(repo, 'assets'));
    await cp(join(REPO, 'assets/AppIcon.icns'), join(repo, 'assets/AppIcon.icns'));
    const app = await installBundle({ ...opts(o), repoDir: repo, port });
    const out = await runLauncher(app, {});
    expect(out.status, out.stderr).toBe(0);
    expect(await readFile(o.logFile, 'utf8')).toContain('fake-build-ran');
  });

  it.runIf(onMac)('the launcher ignores a PORT in its environment: the baked port is the one launchd uses', async () => {
    const o = await setup();
    const port = await listen();
    const app = await installBundle({ ...opts(o), port });
    const out = await runLauncher(app, { PORT: '9' });
    expect(out.status, out.stderr).toBe(0);
    expect(out.stdout).toContain(`--app=http://127.0.0.1:${port}/`);
  });

  it.runIf(onMac)('falls back to another Node 22 when the baked path is gone', async () => {
    const o = await setup();
    const port = await listen();
    const app = await installBundle({ ...opts(o), port, nodePath: '/nonexistent/v22.0.0/bin/node' });
    const out = await runLauncher(app, { PATH: `${dirname(process.execPath)}:${process.env.PATH}` });
    expect(out.status, out.stderr).toBe(0);
    expect(out.stdout).toContain(`--app=http://127.0.0.1:${port}/`);
  });

  it('fails with a message naming the log when no Node 22 exists, and when the repo directory is gone', async () => {
    const run = async (repoDir: string, nodePath: string) => {
      const o = await setup();
      const file = join(await tmp(), 'launcher.sh');
      await writeFile(file, launcherScript({ repoDir, nodePath, label: LABEL, plistPath: o.plist, port: 9, logFile: o.logFile }), { mode: 0o755 });
      const r = spawnSync('/bin/bash', [file], { encoding: 'utf8', env: { HOME: await tmp(), PATH: '/usr/bin:/bin', AI_MONITOR_DRY_OPEN: '1' } });
      return { ...r, logFile: o.logFile };
    };
    const noNode = await run(REPO, '/nonexistent/node');
    expect(noNode.status).toBe(1);
    expect(noNode.stderr).toContain('Node 22 hittades inte');
    expect(noNode.stderr).toContain(noNode.logFile);
    const noRepo = await run('/nonexistent/repo', process.execPath);
    expect(noRepo.status).toBe(1);
    expect(noRepo.stderr).toContain('/nonexistent/repo finns inte längre');
    expect(noRepo.stderr).toContain('npm run install-app');
  });

  it.runIf(onMac)('alerts to reinstall when the LaunchAgent plist is missing and no server answers (nothing is started)', async () => {
    const o = await setup();
    const repo = await tmp();
    await mkdir(join(repo, 'dist/server'), { recursive: true });
    await mkdir(join(repo, 'dist/web'), { recursive: true });
    await writeFile(join(repo, 'dist/server/main.js'), '');
    await writeFile(join(repo, 'dist/web/index.html'), '');
    const file = join(await tmp(), 'launcher.sh');
    const closed = await listen();
    server!.close();
    await writeFile(file, launcherScript({ repoDir: repo, nodePath: process.execPath, label: LABEL, plistPath: o.plist, port: closed, logFile: o.logFile }), { mode: 0o755 });
    const r = spawnSync('/bin/bash', [file], { encoding: 'utf8', env: { HOME: await tmp(), PATH: '/usr/bin:/bin', AI_MONITOR_DRY_OPEN: '1' } });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('saknas');
    expect(r.stderr).toContain(o.plist);
    expect(r.stderr).toContain('npm run install-app');
  });

  it.runIf(onMac)('bakes a spaced, non-ASCII repo path decoded (not percent-encoded), and the launcher can use it', async () => {
    const parent = await tmp();
    const repo = join(parent, 'my rëpo å');
    await mkdir(repo);
    await cp(join(REPO, 'scripts'), join(repo, 'scripts'), { recursive: true });
    await cp(join(REPO, 'assets'), join(repo, 'assets'), { recursive: true });
    await cp(join(REPO, 'package.json'), join(repo, 'package.json'));
    await mkdir(join(repo, 'dist/server'), { recursive: true });
    await mkdir(join(repo, 'dist/web'), { recursive: true });
    await writeFile(join(repo, 'dist/server/main.js'), '');
    await writeFile(join(repo, 'dist/web/index.html'), '');
    // what install-app.mjs does to find the repo: from the script's own URL
    const fromUrl = repoDirFrom(pathToFileURL(join(repo, 'scripts', 'install-app.mjs')).href);
    expect(fromUrl).toBe(repo);
    expect(repoDirFrom('file:///Users/x/my%20repo/scripts/install-app.mjs')).toBe('/Users/x/my repo');
    expect(repoDirFrom('file:///Users/x/%C3%A5%C3%A4%C3%B6/scripts/install-app.mjs')).toBe('/Users/x/åäö');

    const o = await setup();
    const port = await listen(repo);
    const app = await installBundle({ ...opts(o), repoDir: fromUrl, port });
    const launcher = await readFile(join(app, 'Contents/MacOS/ai-monitor'), 'utf8');
    expect(launcher).toContain(`REPO=${shellQuote(repo)}`);
    expect(launcher).not.toContain('%20');
    const plist = JSON.parse(spawnSync('plutil', ['-convert', 'json', '-o', '-', o.plist], { encoding: 'utf8' }).stdout);
    expect(plist.WorkingDirectory).toBe(repo);
    const out = await runLauncher(app, {});
    expect(out.status, out.stderr).toBe(0);
    expect(out.stderr).not.toContain('finns inte längre');
    expect(out.stdout).toContain(`--app=http://127.0.0.1:${port}/`);
  });

  it.runIf(onMac)('refuses an empty dest, and never replaces something that is not an AI Monitor bundle', async () => {
    const o = await setup();
    await expect(installBundle({ ...opts(o), dest: '' })).rejects.toThrow(/empty/);
    const out = spawnSync(process.execPath, [join(REPO, 'scripts/install-app.mjs'), '--dest='], { encoding: 'utf8' });
    expect(out.status).toBe(1);
    expect(out.stderr).toContain('--dest must not be empty');

    // a foreign app with the same name; a loaded job must not be booted out for it either
    const loaded = await setup(RUNNING);
    const app = join(loaded.dest, BUNDLE_NAME);
    await mkdir(join(app, 'Contents'), { recursive: true });
    await writeFile(join(app, 'Contents/Info.plist'), infoPlist({ version: '1' }).replace('local.ai-monitor', 'com.example.other'));
    await writeFile(join(app, 'Contents/keep.txt'), 'x');
    await expect(installBundle(opts(loaded))).rejects.toThrow(/not an AI Monitor bundle/);
    expect((await stat(join(app, 'Contents/keep.txt'))).isFile()).toBe(true);
    expect(loaded.fake.calls.filter((c) => c[1] === 'bootout')).toEqual([]);
    await expect(stat(loaded.plist)).rejects.toThrow();
    // a directory with that name and no Info.plist
    const o2 = await setup();
    await mkdir(join(o2.dest, BUNDLE_NAME), { recursive: true });
    await writeFile(join(o2.dest, BUNDLE_NAME, 'keep.txt'), 'x');
    await expect(installBundle(opts(o2))).rejects.toThrow(/no Info.plist/);
    expect((await stat(join(o2.dest, BUNDLE_NAME, 'keep.txt'))).isFile()).toBe(true);
  });

  it.runIf(onMac)('validates the label: non-empty, letters, digits, "." and "-" only (install, uninstall, plist, launcher, stop)', async () => {
    expect(parseLabel('local.ai-monitor.test-1')).toBe('local.ai-monitor.test-1');
    for (const bad of ['', 'a b', 'a/b', "a'b", 'a;rm', 'å', '../x', 'a&b']) {
      expect(() => parseLabel(bad), JSON.stringify(bad)).toThrow(/invalid label/);
      expect(() => launcherScript({ ...LAUNCHER_OPTS, label: bad })).toThrow(/invalid label/);
      expect(() => launchAgentPlist({ label: bad, wrapperPath: '/w', repoDir: '/r', logFile: '/l', port: 1 })).toThrow(/invalid label/);
    }
    const o = await setup();
    await expect(installBundle({ ...opts(o), label: '../evil' })).rejects.toThrow(/invalid label/);
    await expect(uninstallBundle({ dest: o.dest, launchAgentsDir: o.launchAgentsDir, label: '', exec: o.fake.exec, logFile: '/l', profileDir: '/p' })).rejects.toThrow(/invalid label/);
    expect(o.fake.calls).toEqual([]); // nothing was asked of launchd, nothing written
    expect((await readdir(o.dest)).length).toBe(0);
    const stop = spawnSync(process.execPath, [join(REPO, 'scripts/stop.mjs'), '--label=a b'], { encoding: 'utf8' });
    expect(stop.status).toBe(1);
    expect(stop.stderr).toContain('invalid label');
    const inst = spawnSync(process.execPath, [join(REPO, 'scripts/install-app.mjs'), `--dest=${o.dest}`, `--launch-agents-dir=${o.launchAgentsDir}`, '--label='], { encoding: 'utf8' });
    expect(inst.status).toBe(1);
    expect(inst.stderr).toContain('invalid label');
  });

  it('install: a failing bootout is not reported as "the server was stopped", and says what to do', async () => {
    const o = await setup(RUNNING);
    const exec: Exec = (cmd, args) => (args[0] === 'bootout' ? { status: 5, stdout: '', stderr: 'Boot-out failed: 5\n' } : o.fake.exec(cmd, args));
    await installBundle({ ...opts(o), exec });
    const text = o.messages.join('\n');
    expect(text).toContain('could not boot out');
    expect(text).toContain('Boot-out failed: 5');
    expect(text).toContain('npm run stop -- --unload');
    expect(text).not.toContain('the server was stopped');
  });

  it('install: a failing bootstrap says that the app loads the job at its next start', async () => {
    const o = await setup(undefined);
    const exec: Exec = (cmd, args) => (args[0] === 'bootstrap' ? { status: 5, stdout: '', stderr: 'Bootstrap failed: 5\n' } : o.fake.exec(cmd, args));
    await installBundle({ ...opts(o), exec });
    expect(o.messages.join('\n')).toMatch(/could not load[^\n]*the app loads it itself at its next start/);
  });

  it('uninstall: a failing bootout is reported honestly (server may still run), and the files are still removed', async () => {
    const o = await setup(RUNNING);
    const app = await installBundle(opts(o));
    o.messages.length = 0;
    const exec: Exec = (cmd, args) => (args[0] === 'bootout' ? { status: 5, stdout: '', stderr: 'Boot-out failed: 5\n' } : o.fake.exec(cmd, args));
    await uninstallBundle({ dest: o.dest, launchAgentsDir: o.launchAgentsDir, label: LABEL, uid: 501, exec, log: o.log, logFile: o.logFile, profileDir: '/p' });
    const text = o.messages.join('\n');
    expect(text).toContain('could not boot out');
    expect(text).toContain('may still be running');
    expect(text).not.toContain('the server was stopped');
    await expect(stat(app)).rejects.toThrow();
    await expect(stat(o.plist)).rejects.toThrow();
  });

  it('refuses to install under Node older than 22', async () => {
    const o = await setup();
    await expect(installBundle({ ...opts(o), nodeVersion: 'v18.20.0' })).rejects.toThrow(/Node 22/);
  });

  it('uninstall: boots out a loaded job, removes the plist and the bundle, and names the log and the Chrome profile it keeps', async () => {
    const o = await setup(RUNNING);
    const app = await installBundle(opts(o));
    o.fake.calls.length = 0;
    o.messages.length = 0;
    await uninstallBundle({ dest: o.dest, launchAgentsDir: o.launchAgentsDir, label: LABEL, uid: 501, exec: o.fake.exec, log: o.log, logFile: o.logFile, profileDir: '/tmp/profile-x' });
    expect(o.fake.calls).toEqual([['launchctl', 'print', `gui/501/${LABEL}`], ['launchctl', 'bootout', `gui/501/${LABEL}`]]);
    await expect(stat(app)).rejects.toThrow();
    await expect(stat(o.plist)).rejects.toThrow();
    const text = o.messages.join('\n');
    expect(text).toContain(o.logFile);
    expect(text).toContain('/tmp/profile-x');
  });

  it('uninstall: does not boot out a job that is not loaded, and is fine when nothing is installed', async () => {
    const o = await setup(undefined);
    await installBundle(opts(o));
    o.fake.calls.length = 0;
    await uninstallBundle({ dest: o.dest, launchAgentsDir: o.launchAgentsDir, label: LABEL, uid: 501, exec: o.fake.exec, log: o.log, logFile: o.logFile, profileDir: '/tmp/p' });
    expect(o.fake.calls.map((c) => c[1])).toEqual(['print']);
    await expect(uninstallBundle({ dest: o.dest, launchAgentsDir: o.launchAgentsDir, label: LABEL, uid: 501, exec: o.fake.exec, log: o.log, logFile: o.logFile, profileDir: '/tmp/p' })).resolves.toBeUndefined();
  });

  it('uninstall: refuses a foreign bundle and then touches nothing (no bootout, plist kept)', async () => {
    const o = await setup(RUNNING);
    await writeFile(o.plist, 'x');
    const app = join(o.dest, BUNDLE_NAME);
    await mkdir(join(app, 'Contents'), { recursive: true });
    await writeFile(join(app, 'Contents/Info.plist'), infoPlist({ version: '1' }).replace('local.ai-monitor', 'com.example.other'));
    await expect(uninstallBundle({ dest: o.dest, launchAgentsDir: o.launchAgentsDir, label: LABEL, uid: 501, exec: o.fake.exec, log: o.log, logFile: o.logFile, profileDir: '/tmp/p' })).rejects.toThrow(/not an AI Monitor bundle/);
    expect(o.fake.calls.filter((c) => c[1] === 'bootout')).toEqual([]);
    expect((await stat(o.plist)).isFile()).toBe(true);
    expect((await stat(join(app, 'Contents/Info.plist'))).isFile()).toBe(true);
  });

  it.runIf(onMac)('npm run install-app and uninstall-app work end to end in temp dirs with a test label (nothing real is touched)', async () => {
    const dest = await tmp();
    const launchAgentsDir = await tmp();
    const stateDir = await tmp();
    const label = `local.ai-monitor.test-${Date.now()}`;
    const target = `gui/${process.getuid!()}/${label}`;
    const loaded = () => spawnSync('launchctl', ['print', target], { encoding: 'utf8' }).status === 0;
    const common = [`--dest=${dest}`, `--launch-agents-dir=${launchAgentsDir}`, `--label=${label}`];
    const env = { ...process.env, AI_MONITOR_STATE_DIR: stateDir, AI_MONITOR_DRY_OPEN: '1' };
    await writeFile(join(stateDir, 'server.pid'), '123\n'); // a T13 leftover
    try {
      const inst = spawnSync(process.execPath, [join(REPO, 'scripts/install-app.mjs'), ...common, '--port=52999'], { encoding: 'utf8', env });
      expect(inst.status, inst.stderr).toBe(0);
      expect(inst.stdout).toContain(join(dest, BUNDLE_NAME));
      expect((await stat(join(launchAgentsDir, `${label}.plist`))).isFile()).toBe(true);
      expect((await stat(join(dest, BUNDLE_NAME, 'Contents/MacOS/ai-monitor-server'))).isFile()).toBe(true);
      await expect(stat(join(stateDir, 'server.pid'))).rejects.toThrow();
      const plist = JSON.parse(spawnSync('plutil', ['-convert', 'json', '-o', '-', join(launchAgentsDir, `${label}.plist`)], { encoding: 'utf8' }).stdout);
      expect(plist).toMatchObject({ Label: label, StandardOutPath: join(stateDir, 'server.log'), EnvironmentVariables: { PORT: '52999', AI_MONITOR_LAUNCHD_LABEL: label } });
      // loaded by the installer but not started (RunAtLoad false, no process)
      expect(loaded()).toBe(true);
      expect(spawnSync('launchctl', ['print', target], { encoding: 'utf8' }).stdout).toMatch(/^\tstate = not running$/m);

      const un = spawnSync(process.execPath, [join(REPO, 'scripts/uninstall-app.mjs'), ...common], { encoding: 'utf8', env });
      expect(un.status, un.stderr).toBe(0);
      expect(un.stdout).toContain(join(stateDir, 'server.log'));
      expect(un.stdout).toContain('chrome-profile');
      await expect(stat(join(dest, BUNDLE_NAME))).rejects.toThrow();
      await expect(stat(join(launchAgentsDir, `${label}.plist`))).rejects.toThrow();
      expect(loaded()).toBe(false);
      // a second uninstall is harmless
      const again = spawnSync(process.execPath, [join(REPO, 'scripts/uninstall-app.mjs'), ...common], { encoding: 'utf8', env });
      expect(again.status, again.stderr).toBe(0);
    } finally {
      spawnSync('launchctl', ['bootout', target]); // never leave a test job loaded
    }
  });

  it.runIf(onMac)('npm run stop reports clearly when the server is not running via the app (test label, never loaded)', () => {
    const out = spawnSync(process.execPath, [join(REPO, 'scripts/stop.mjs'), `--label=local.ai-monitor.test-never-${Date.now()}`], { encoding: 'utf8' });
    expect(out.status, out.stderr).toBe(0);
    expect(out.stdout).toContain('not running via the app');
    expect(out.stdout).toContain('Ctrl-C');
  });
});
