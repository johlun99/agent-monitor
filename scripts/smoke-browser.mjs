// Browser smoke test: loads the built app in headless Chrome and fails on any page exception or console error.
//
//   npm run build && npm run smoke
//
// Why: the Node tests cannot see browser-only failures (e.g. "Illegal invocation" from timers called as methods
// crashed the page while every test passed). Build is NOT part of this script: dist/ must already exist.
// Starts dist/server/main.js on a free port (never 4317) with the test fixtures and a temp data dir, and drives
// headless Chrome over the DevTools protocol (Node's built-in WebSocket, no dependencies), as scripts/shots.mjs.
// Always http://127.0.0.1. On any exit path (error, SIGINT, SIGTERM, uncaught exception) the server and Chrome
// are killed and the temp dirs removed. Exits 1 on any exception.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromeBinary, realWhich } from './platform.mjs';

const CHROME = chromeBinary({ platform: process.platform, env: process.env, which: realWhich });
const SETTLE_MS = 3000;
const URLS = [
  '/?theme=terminal',
  '/?theme=deepsea',
  '/?theme=terminal&sim=24',
  '/?theme=constellation&sim=9',
  '/?theme=reef&sim=9',
];
const KEY_URL = '/?theme=terminal';   // the page where `u` is pressed once

const root = fileURLToPath(new URL('..', import.meta.url));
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

/** Minimal DevTools protocol client: send(method, params) resolves with the result; events are collected. */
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
let cdp;
const tempDirs = [];
let stopping = false;

// Rejects as soon as a child fails to spawn or exits while we still need it.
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

const describeValue = (a) => a.value ?? a.description ?? a.type;

/** Exceptions and console errors among the events since the last reset; the favicon 404 is ignored. */
function problems(events) {
  const out = [];
  for (const e of events) {
    if (e.method === 'Runtime.exceptionThrown') {
      const d = e.params.exceptionDetails;
      out.push(`exception: ${d?.exception?.description ?? d?.text}`);
    } else if (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') {
      out.push(`console.error: ${e.params.args.map(describeValue).join(' ')}`);
    } else if (e.method === 'Log.entryAdded' && e.params.entry.level === 'error') {
      const { text, url } = e.params.entry;
      if (/favicon/i.test(`${url ?? ''} ${text ?? ''}`)) continue;
      out.push(`log.error: ${text}${url ? ` (${url})` : ''}`);
    }
  }
  return out;
}

async function canvasSize() {
  const r = await cdp.send('Runtime.evaluate', {
    expression: `(() => { const c = document.getElementById('stage'); return c ? [c.width, c.height] : null; })()`,
    returnByValue: true,
  });
  return r.result.value;
}

async function main() {
  if (!existsSync(join(root, 'dist/server/main.js')) || !existsSync(join(root, 'dist/web/index.html'))) {
    throw new Error('dist/ is missing: run `npm run build` first (the smoke test does not build)');
  }
  if (!existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME}`);

  const dataDir = await mkdtemp(join(tmpdir(), 'ai-monitor-smoke-data-'));
  tempDirs.push(dataDir);
  const port = await freePort();   // never DEFAULT_PORT (4317): that is the real monitor
  server = watchChild('the server', spawn(process.execPath, ['dist/server/main.js'], {
    cwd: root,
    env: {
      ...process.env, PORT: String(port),
      CLAUDE_HOME: join(root, 'test/fixtures/claude-home'), AI_MONITOR_DATA_DIR: dataDir,
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  }));
  await orFail(waitFor('the server', async () => (await fetch(`http://127.0.0.1:${port}/`)).ok));

  const debugPort = await freePort();
  const profile = await mkdtemp(join(tmpdir(), 'ai-monitor-smoke-chrome-'));
  tempDirs.push(profile);
  chrome = watchChild('Chrome', spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
    '--hide-scrollbars', '--force-device-scale-factor=1', '--no-first-run', '--no-default-browser-check',
    '--window-size=1280,800', 'about:blank',
  ], { stdio: 'ignore' }));
  const page = await orFail(waitFor('Chrome DevTools', async () => {
    const list = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
    return list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  }));
  cdp = await orFail(connect(page.webSocketDebuggerUrl));
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

  let failed = 0;
  for (const path of URLS) {
    cdp.events.length = 0;
    await orFail(cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}${path}` }));
    await orFail(sleep(SETTLE_MS));
    const found = problems(cdp.events);
    const size = await orFail(canvasSize());
    if (!size) found.push('no canvas#stage on the page');
    else if (size[0] === 300 && size[1] === 150) found.push('canvas still has the default size 300x150');

    let keyNote = '';
    if (path === KEY_URL) {
      cdp.events.length = 0;
      for (const type of ['keyDown', 'keyUp']) {
        await orFail(cdp.send('Input.dispatchKeyEvent', { type, key: 'u', code: 'KeyU', text: type === 'keyDown' ? 'u' : undefined, windowsVirtualKeyCode: 85 }));
      }
      await orFail(sleep(500));
      const afterKey = problems(cdp.events);
      found.push(...afterKey.map((p) => `after U: ${p}`));
      keyNote = ', U pressed';
    }

    const ok = found.length === 0;
    if (!ok) failed++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${path}  canvas ${size ? size.join('x') : '-'}${keyNote}`);
    for (const p of found) console.log(`       ${p}`);
  }
  console.log(failed === 0 ? `smoke: ${URLS.length} pages ok` : `smoke: ${failed} of ${URLS.length} pages failed`);
  return failed === 0 ? 0 : 1;
}

/** Kills both children and removes the temp dirs. Safe to call more than once. */
let cleaning;
function cleanup() {
  cleaning ??= (async () => {
    stopping = true;
    try { cdp?.close(); } catch { /* closed */ }
    chrome?.kill('SIGTERM');
    server?.kill('SIGTERM');
    await sleep(300);
    for (const d of tempDirs) await rm(d, { recursive: true, force: true }).catch(() => {});
  })();
  return cleaning;
}

function exitAfterCleanup(code, message) {
  if (message) console.error(`smoke: ${message}`);
  cleanup().finally(() => process.exit(code));
}
process.on('SIGINT', () => exitAfterCleanup(130));
process.on('SIGTERM', () => exitAfterCleanup(143));
process.on('uncaughtException', (e) => exitAfterCleanup(1, e instanceof Error ? e.stack ?? e.message : String(e)));
process.on('unhandledRejection', (e) => exitAfterCleanup(1, e instanceof Error ? e.message : String(e)));

let code = 1;
try {
  code = await orFail(main());
} catch (e) {
  console.error(`smoke: ${e instanceof Error ? e.message : e}`);
}
exitAfterCleanup(code);
