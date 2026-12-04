import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { request, type Server } from 'node:http';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { ALIVE_MS, createHttpServer } from '../../src/server/http.js';
import { createSnapshotHub } from '../../src/server/hub.js';
import type { Snapshot } from '../../src/shared/model.js';

function fakeHub() {
  let snap: Snapshot = { at: 1, agents: [] };
  let isReady = true;
  let polledAt = 5000;
  const ls = new Set<(s: Snapshot) => void>();
  return {
    start() {}, stop() {},
    current: () => snap,
    ready: () => isReady,
    lastPollAt: () => polledAt,
    setPolledAt(v: number) { polledAt = v; },
    setReady(v: boolean) { isReady = v; },
    subscribe(l: (s: Snapshot) => void) { ls.add(l); return () => void ls.delete(l); },
    count: () => ls.size,
    push(s: Snapshot) { snap = s; ls.forEach((l) => l(s)); },
  };
}

let server: Server;
let hub: ReturnType<typeof fakeHub>;
let base: string;
let port: number;

beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aim-'));
  mkdirSync(join(dir, 'web', 'assets'), { recursive: true });
  writeFileSync(join(dir, 'web', 'index.html'), '<h1>hi</h1>');
  writeFileSync(join(dir, 'package.json'), '{}');
  mkdirSync(join(dir, 'web2'));
  writeFileSync(join(dir, 'web2', 'x.txt'), 'secret');
  hub = fakeHub();
  server = createHttpServer({ hub, staticDir: join(dir, 'web'), build: '1796377080' });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

function rawGet(path: string, method = 'GET', headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const u = new URL(base);
    request({ host: u.hostname, port: u.port, path, method, headers }, (res) => {
      res.resume();
      resolve(res.statusCode!);
    }).on('error', reject).end();
  });
}

describe('http server', () => {
  it('binds to 127.0.0.1', () => {
    expect((server.address() as AddressInfo).address).toBe('127.0.0.1');
  });

  it('serves /api/snapshot as json', async () => {
    const res = await fetch(`${base}/api/snapshot`);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({ at: 1, agents: [] });
  });

  it('serves /api/health: the build id of the running code and the time of the latest finished poll', async () => {
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ build: '1796377080', polledAt: 5000 });
    hub.setPolledAt(9000);
    expect(await (await fetch(`${base}/api/health`)).json()).toEqual({ build: '1796377080', polledAt: 9000 });
    // answers while the hub is not ready too: it is the launcher's question "which code runs here"
    hub.setReady(false);
    expect((await fetch(`${base}/api/health`)).status).toBe(200);
  });

  it('/api/health allows HEAD (headers only) and refuses POST', async () => {
    const head = await fetch(`${base}/api/health`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await head.text()).toBe('');
    expect((await fetch(`${base}/api/health`, { method: 'POST' })).status).toBe(405);
  });

  it('answers /api/snapshot with 503 until the hub is ready', async () => {
    hub.setReady(false);
    const res = await fetch(`${base}/api/snapshot`);
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toBe('no-store');
    await res.text();
    hub.setReady(true);
    expect((await fetch(`${base}/api/snapshot`)).status).toBe(200);
  });

  it('holds back the first /events snapshot until the hub is ready (only `alive` is sent meanwhile)', async () => {
    hub.setReady(false);
    const ac = new AbortController();
    const res = await fetch(`${base}/events`, { signal: ac.signal });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    await vi.waitFor(() => expect(hub.count()).toBe(1));
    let buf = '';
    const until = async (re: RegExp) => {
      while (!re.test(buf)) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value);
      }
    };
    await until(/event: alive/);
    await new Promise((r) => setTimeout(r, 50));
    expect(buf).toBe('event: alive\ndata: {"polledAt":5000}\n\n');
    hub.setReady(true);
    hub.push({ at: 7, agents: [] });
    await until(/event: snapshot/);
    expect(buf).toBe('event: alive\ndata: {"polledAt":5000}\n\nevent: snapshot\ndata: {"at":7,"agents":[]}\n\n');
    ac.abort();
  });

  it('serves index.html at /', async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('<h1>hi</h1>');
  });

  it('streams an initial snapshot and then a change over /events', async () => {
    const ac = new AbortController();
    const res = await fetch(`${base}/events`, { signal: ac.signal });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const read = async (n: number) => {
      while ((buf.match(/event: snapshot/g) ?? []).length < n) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value);
      }
    };
    await read(1);
    expect(buf).toContain('event: snapshot\ndata: {"at":1,"agents":[]}\n\n');
    hub.push({ at: 2, agents: [] });
    await read(2);
    expect(buf).toContain('"at":2');
    ac.abort();
  });

  it('sends `alive` with the hub\'s lastPollAt right after the initial snapshot', async () => {
    const ac = new AbortController();
    const res = await fetch(`${base}/events`, { signal: ac.signal });
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    while (!buf.includes('event: alive')) buf += dec.decode((await reader.read()).value);
    expect(buf).toBe('event: snapshot\ndata: {"at":1,"agents":[]}\n\nevent: alive\ndata: {"polledAt":5000}\n\n');
    ac.abort();
  });

  it('sends `alive` every 5 s with the current lastPollAt, never a `: ping`, and stops on disconnect', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const ac = new AbortController();
      const res = await fetch(`${base}/events`, { signal: ac.signal });
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let first = '';
      while (!first.includes('event: alive')) first += dec.decode((await reader.read()).value);
      expect(vi.getTimerCount()).toBe(1);
      hub.setPolledAt(9000);
      vi.advanceTimersByTime(ALIVE_MS);
      expect(dec.decode((await reader.read()).value)).toBe('event: alive\ndata: {"polledAt":9000}\n\n');
      hub.setPolledAt(9500);
      vi.advanceTimersByTime(ALIVE_MS);
      expect(dec.decode((await reader.read()).value)).toBe('event: alive\ndata: {"polledAt":9500}\n\n');
      ac.abort();
      await vi.waitFor(() => expect(vi.getTimerCount()).toBe(0));
    } finally {
      vi.useRealTimers();
    }
  });

  it('answers / with 503 and the Swedish text when index.html does not exist', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'aim-empty-'));
    const srv = createHttpServer({ hub, staticDir: join(empty, 'web') });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const b = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    try {
      for (const path of ['/', '/index.html']) {
        const res = await fetch(`${b}${path}`);
        expect(res.status, path).toBe(503);
        expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
        expect(await res.text()).toBe('Webbappen är inte byggd – kör npm run build');
      }
      expect((await fetch(`${b}/missing.js`)).status).toBe(404);
      expect((await fetch(`${b}/assets/`)).status).toBe(404);
    } finally {
      srv.closeAllConnections();
      await new Promise((r) => srv.close(r));
    }
  });

  it('answers a missing file with 404 and an existing one with 200', async () => {
    expect((await fetch(`${base}/missing.js`)).status).toBe(404);
    expect((await fetch(`${base}/index.html`)).status).toBe(200);
  });

  it('rejects traversal', async () => {
    for (const p of ['/../../etc/passwd', '/%2e%2e/%2e%2e/etc/passwd', '/assets/..%2f..%2fpackage.json']) {
      expect(await rawGet(p), p).toBe(404);
    }
  });

  it('rejects sibling-prefix paths', async () => {
    for (const p of ['/../web2/x.txt', '/%2e%2e/web2/x.txt', '/..%2fweb2%2fx.txt']) {
      expect(await rawGet(p), p).toBe(404);
    }
  });

  it('rejects foreign Host headers with 403 on every route', async () => {
    for (const path of ['/', '/api/snapshot', '/api/health', '/events']) {
      expect(await rawGet(path, 'GET', { Host: `evil.example:${port}` }), path).toBe(403);
      expect(await rawGet(path, 'GET', { Host: 'evil.example' }), path).toBe(403);
    }
    expect(hub.count()).toBe(0);
    expect(await rawGet('/api/snapshot', 'GET', { Host: `127.0.0.1:${port}` })).toBe(200);
    expect(await rawGet('/api/snapshot', 'GET', { Host: `localhost:${port}` })).toBe(200);
    expect(await rawGet('/api/snapshot', 'GET', { Host: `LocalHost:${port}` })).toBe(200);
  });

  it('allows HEAD on /api/snapshot but not /events, without subscribing or setting timers', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      expect(await rawGet('/api/snapshot', 'HEAD')).toBe(200);
      expect(await rawGet('/events', 'HEAD')).toBe(405);
      expect(hub.count()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('unsubscribes from the hub when an /events client disconnects', async () => {
    const ac = new AbortController();
    const res = await fetch(`${base}/events`, { signal: ac.signal });
    await res.body!.getReader().read();
    expect(hub.count()).toBe(1);
    ac.abort();
    await vi.waitFor(() => expect(hub.count()).toBe(0));
  });

  it('rejects POST with 405', async () => {
    expect((await fetch(`${base}/`, { method: 'POST' })).status).toBe(405);
  });

  it('a source whose first snapshot rejects still leaves loading: 200 and an /events event', async () => {
    const hub2 = createSnapshotHub({
      source: { id: 'broken', snapshot: () => Promise.reject(new Error('boom')), watchPaths: () => [] },
      pollMs: 60_000,
    });
    const srv = createHttpServer({ hub: hub2, staticDir: tmpdir() });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const b = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    try {
      hub2.start();
      await vi.waitFor(() => expect(hub2.ready()).toBe(true));
      const res = await fetch(`${b}/api/snapshot`);
      expect(res.status).toBe(200);
      expect((await res.json()).agents).toEqual([]);
      const ac = new AbortController();
      const ev = await fetch(`${b}/events`, { signal: ac.signal });
      const { value } = await ev.body!.getReader().read();
      expect(new TextDecoder().decode(value)).toMatch(/^event: snapshot\ndata: \{"at":\d+,"agents":\[\]\}\n\n/);
      ac.abort();
    } finally {
      hub2.stop();
      srv.closeAllConnections();
      await new Promise((r) => srv.close(r));
    }
  });
});
