// npm run make-icon [-- --out=<dir>]
// assets/icon.svg → PNGs at every iconset size → assets/AppIcon.icns.
// The SVG is rendered by the installed Chrome (headless, over the DevTools protocol, as in scripts/shots.mjs: Node's
// built-in WebSocket, no dependencies) with a transparent background, once per size so the small sizes stay crisp
// rather than being scaled down. macOS `sips` checks the PNG sizes and `iconutil` builds the .icns.
// PNGs and the .iconset end up in --out (default shots/icon, which is git-ignored).
import { spawn, execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const root = fileURLToPath(new URL('..', import.meta.url));
// iconset file name → pixel size (Apple's layout: 16–512 pt at 1x and 2x)
const ICONSET = {
  'icon_16x16.png': 16, 'icon_16x16@2x.png': 32,
  'icon_32x32.png': 32, 'icon_32x32@2x.png': 64,
  'icon_128x128.png': 128, 'icon_128x128@2x.png': 256,
  'icon_256x256.png': 256, 'icon_256x256@2x.png': 512,
  'icon_512x512.png': 512, 'icon_512x512@2x.png': 1024,
};

const { values } = parseArgs({ options: { out: { type: 'string', default: join(root, 'shots', 'icon') } } });
const outDir = resolve(values.out);
const iconset = join(outDir, 'AppIcon.iconset');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(what, fn, timeoutMs = 15000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* not up yet */ }
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(150);
  }
}
const freePort = () => new Promise((resolvePort, reject) => {
  const srv = createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolvePort(port)); });
});

/** Minimal DevTools protocol client: send(method, params) resolves with the result. */
async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolveOpen, reject) => {
    ws.addEventListener('open', resolveOpen, { once: true });
    ws.addEventListener('error', () => reject(new Error('DevTools WebSocket failed')), { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve: ok, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`)); else ok(msg.result);
    }
  });
  ws.addEventListener('close', () => {
    for (const { reject } of pending.values()) reject(new Error('DevTools connection closed'));
    pending.clear();
  });
  return {
    send(method, params = {}) {
      const id = nextId++;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((ok, reject) => pending.set(id, { resolve: ok, reject }));
    },
    close() { ws.close(); },
  };
}

let chrome;
let profile;
let cdp;
async function cleanup() {
  try { cdp?.close(); } catch { /* closed */ }
  chrome?.kill('SIGTERM');
  await sleep(300);
  if (profile) await rm(profile, { recursive: true, force: true }).catch(() => {});
}

async function main() {
  const svg = await readFile(join(root, 'assets', 'icon.svg'));
  await rm(iconset, { recursive: true, force: true });
  await mkdir(iconset, { recursive: true });

  const debugPort = await freePort();
  profile = await mkdtemp(join(tmpdir(), 'ai-monitor-icon-'));
  chrome = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
    '--hide-scrollbars', '--force-device-scale-factor=1', '--no-first-run', '--no-default-browser-check', 'about:blank',
  ], { stdio: 'ignore' });
  const earlyExit = new Promise((_, reject) => {
    chrome.once('error', (e) => reject(new Error(`Chrome failed: ${e.message}`)));
    chrome.once('exit', (code) => reject(new Error(`Chrome exited early (code ${code})`)));
  });
  earlyExit.catch(() => {});
  const orFail = (p) => Promise.race([p, earlyExit]);

  const page = await orFail(waitFor('Chrome DevTools', async () => {
    const list = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
    return list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  }));
  cdp = await orFail(connect(page.webSocketDebuggerUrl));
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });

  const dataUrl = `data:image/svg+xml;base64,${svg.toString('base64')}`;
  const png = {};
  for (const size of new Set(Object.values(ICONSET))) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: size, height: size, deviceScaleFactor: 1, mobile: false });
    const html = `<!doctype html><body style="margin:0;background:transparent"><img id="i" src="${dataUrl}" width="${size}" height="${size}" style="display:block">`;
    await orFail(cdp.send('Page.navigate', { url: `data:text/html;base64,${Buffer.from(html).toString('base64')}` }));
    await orFail(waitFor('the SVG to load', async () => (await cdp.send('Runtime.evaluate', {
      expression: `(() => { const i = document.getElementById('i'); return !!i && i.complete && i.naturalWidth > 0; })()`,
      returnByValue: true,
    })).result.value));
    const { data } = await orFail(cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }));
    png[size] = Buffer.from(data, 'base64');
    await writeFile(join(outDir, `icon-${size}.png`), png[size]);
  }

  for (const [name, size] of Object.entries(ICONSET)) {
    await writeFile(join(iconset, name), png[size]);
    const w = execFileSync('sips', ['-g', 'pixelWidth', join(iconset, name)], { encoding: 'utf8' }).match(/pixelWidth: (\d+)/)?.[1];
    if (Number(w) !== size) throw new Error(`${name} is ${w} px wide, expected ${size}`);
  }
  const icns = join(outDir, 'AppIcon.icns');
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', icns]);
  await copyFile(icns, join(root, 'assets', 'AppIcon.icns'));
  console.log(`${join(root, 'assets', 'AppIcon.icns')}\nPNGs: ${outDir}/icon-<size>.png`);
}

let code = 0;
try {
  await main();
} catch (e) {
  console.error(`make-icon: ${e instanceof Error ? e.message : e}`);
  code = 1;
}
await cleanup();
process.exit(code);
