// Screenshots of every theme × view × agent count, from the built app with the simulator.
//
//   npm run shots -- [--theme=<id>|all (default)] [--counts=5,24] [--port=<n>] [--skip-build]
//
// Builds, starts dist/server/main.js on a free port (or --port) and drives headless Chrome over the DevTools protocol
// (Node's built-in WebSocket, no dependencies). Chrome's plain `--screenshot` cannot be used: with virtual
// time it freezes Date.now, so the simulator and the fade-in never advance and the canvas comes out empty.
// Each page gets ~3 s of real time before the capture. Output: shots/<theme>-<view>-<n>.png.
// Always http://127.0.0.1 (the server rejects other Host headers; headless hangs on file://).
// Several runs can go at once (each picks its own ports). If the server or Chrome fails to start or exits early,
// the run stops at once; on any exit path (error, SIGINT, SIGTERM, uncaught exception) both children are killed.
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeBinary, realWhich } from './platform.mjs';
import { parseArgs } from 'node:util';

const CHROME = chromeBinary({ platform: process.platform, env: process.env, which: realWhich });
const SETTLE_MS = 3000;
// Same order as src/web/themes/ids.ts (THEME_ORDER).
const THEMES = ['deepsea', 'terminal', 'constellation', 'reef'];
// CSS px, as src/web/layout/viewport.ts (VIEWPORTS); captured at device scale 1.
const VIEWS = { studio: [2560, 1440], macbook: [1728, 1117], dell: [1440, 2560] };

const { values } = parseArgs({
  options: {
    theme: { type: 'string', default: 'all' },
    counts: { type: 'string', default: '5,24' },
    port: { type: 'string' },
    'skip-build': { type: 'boolean', default: false },
  },
});
if (values.port !== undefined && !/^\d+$/.test(values.port)) {
  console.error(`shots: invalid --port "${values.port}"`);
  process.exit(1);
}
const themes = values.theme === 'all' ? THEMES : [values.theme];
const counts = values.counts.split(',').map((c) => Number(c.trim())).filter((n) => Number.isInteger(n) && n >= 0);
const root = fileURLToPath(new URL('..', import.meta.url));
const outDir = join(root, 'shots');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(what, fn, timeoutMs = 15000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch { /* not up yet */ }
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(150);
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** Minimal DevTools protocol client: send(method, params) resolves with the result. */
async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('DevTools WebSocket failed')), { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  const events = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
      else resolve(msg.result);
    } else if (msg.method) events.push(msg);
  });
  ws.addEventListener('close', () => {
    for (const { reject } of pending.values()) reject(new Error('DevTools connection closed'));
    pending.clear();
  });
  return {
    events,
    send(method, params = {}) {
      const id = nextId++;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
    },
    close() { ws.close(); },
  };
}

let server;
let chrome;
let profile;
let cdp;
let stopping = false;

// Rejects as soon as a child fails to spawn (e.g. ENOENT) or exits while we still need it.
let failChild;
const childFailure = new Promise((_, reject) => { failChild = reject; });
childFailure.catch(() => {});   // observed via Promise.race below

function watchChild(name, child) {
  child.once('error', (e) => failChild(new Error(`${name} failed: ${e.message}`)));
  child.once('exit', (code, signal) => {
    if (!stopping) failChild(new Error(`${name} exited early (code ${code}, signal ${signal})`));
  });
  return child;
}
const orFail = (p) => Promise.race([p, childFailure]);

async function main() {
  if (!values['skip-build']) {
    const b = spawnSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
    if (b.status !== 0) throw new Error('npm run build failed');
  }
  await mkdir(outDir, { recursive: true });

  // The simulator replaces the server's data; point the server at the test fixtures so it never reads ~/.claude here.
  const port = values.port !== undefined ? Number(values.port) : await freePort();
  server = watchChild('the server', spawn(process.execPath, ['dist/server/main.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), CLAUDE_HOME: join(root, 'test/fixtures/claude-home') },
    stdio: ['ignore', 'inherit', 'inherit'],
  }));
  await orFail(waitFor('the server', async () => (await fetch(`http://127.0.0.1:${port}/`)).ok));

  const debugPort = await freePort();
  profile = await mkdtemp(join(tmpdir(), 'ai-monitor-shots-'));
  chrome = watchChild('Chrome', spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
    '--hide-scrollbars', '--force-device-scale-factor=1', '--no-first-run', '--no-default-browser-check',
    '--window-size=2560,2560', 'about:blank',
  ], { stdio: 'ignore' }));
  const page = await orFail(waitFor('Chrome DevTools', async () => {
    const list = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
    return list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  }));
  cdp = await orFail(connect(page.webSocketDebuggerUrl));
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  const written = [];
  for (const theme of themes) {
    for (const [view, [w, h]] of Object.entries(VIEWS)) {
      for (const n of counts) {
        await orFail(cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }));
        cdp.events.length = 0;
        const url = `http://127.0.0.1:${port}/?theme=${encodeURIComponent(theme)}&sim=${n}&seed=1`;
        await orFail(cdp.send('Page.navigate', { url }));
        await orFail(sleep(SETTLE_MS));
        const { data } = await orFail(cdp.send('Page.captureScreenshot', { format: 'png' }));
        const file = join(outDir, `${theme}-${view}-${n}.png`);
        await writeFile(file, Buffer.from(data, 'base64'));
        written.push(file);
        for (const e of cdp.events) {
          if (e.method === 'Runtime.exceptionThrown') console.error(`  exception (${theme}-${view}-${n}):`, e.params.exceptionDetails?.exception?.description ?? e.params.exceptionDetails?.text);
          if (e.method === 'Runtime.consoleAPICalled' && (e.params.type === 'error' || e.params.type === 'warning')) {
            console.error(`  console.${e.params.type} (${theme}-${view}-${n}):`, e.params.args.map((a) => a.value ?? a.description).join(' '));
          }
        }
        console.log(file);
      }
    }
  }
  console.log(`${written.length} screenshots in ${outDir}`);
}

/** Kills both children and removes the temp profile. Safe to call more than once. */
let cleaning;
function cleanup() {
  cleaning ??= (async () => {
    stopping = true;
    try { cdp?.close(); } catch { /* closed */ }
    chrome?.kill('SIGTERM');
    server?.kill('SIGTERM');
    await sleep(300);
    if (profile) await rm(profile, { recursive: true, force: true }).catch(() => {});
  })();
  return cleaning;
}

function exitAfterCleanup(code, message) {
  if (message) console.error(`shots: ${message}`);
  cleanup().finally(() => process.exit(code));
}
process.on('SIGINT', () => exitAfterCleanup(130));
process.on('SIGTERM', () => exitAfterCleanup(143));
process.on('uncaughtException', (e) => exitAfterCleanup(1, e instanceof Error ? e.stack ?? e.message : String(e)));
process.on('unhandledRejection', (e) => exitAfterCleanup(1, e instanceof Error ? e.message : String(e)));

let code = 0;
try {
  await orFail(main());
} catch (e) {
  console.error(`shots: ${e instanceof Error ? e.message : e}`);
  code = 1;
}
// exit explicitly: after an early failure main() may still be polling, and must not go on to spawn anything
exitAfterCleanup(code);
