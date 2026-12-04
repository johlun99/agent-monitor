import { describe, it, expect, vi } from 'vitest';
import { createStore, STALE_MS, CHECK_MS } from '../../src/web/store.js';
import type { Snapshot } from '../../src/shared/model.js';

class FakeES {
  static last: FakeES;
  listeners = new Map<string, ((e: { data: string }) => void)[]>();
  closed = false;
  constructor(public url: string) { FakeES.last = this; }
  addEventListener(type: string, cb: (e: { data: string }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), cb]);
  }
  emit(type: string, data = '') { (this.listeners.get(type) ?? []).forEach((cb) => cb({ data })); }
  close() { this.closed = true; }
}

const snap = (at: number): Snapshot => ({ at, agents: [] });
const flush = () => new Promise((r) => setTimeout(r, 0));

function make(fetchImpl: typeof fetch) {
  return createStore({
    baseUrl: 'http://x',
    EventSourceImpl: FakeES as unknown as typeof EventSource,
    fetchImpl,
  });
}

describe('store', () => {
  it('fetches /api/snapshot at start and opens /events', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => snap(1) })) as unknown as typeof fetch;
    const store = make(fetchImpl);
    await flush();
    expect(fetchImpl).toHaveBeenCalledWith('http://x/api/snapshot');
    expect(FakeES.last.url).toBe('http://x/events');
    expect(store.current()).toEqual({ snapshot: snap(1), offline: false });
    store.close();
  });

  it('a snapshot event updates and clears offline, notifying listeners', async () => {
    const store = make((async () => { throw new Error('down'); }) as unknown as typeof fetch);
    await flush();
    expect(store.current()).toEqual({ snapshot: null, offline: true });
    const l = vi.fn();
    store.subscribe(l);
    FakeES.last.emit('snapshot', JSON.stringify(snap(2)));
    expect(store.current()).toEqual({ snapshot: snap(2), offline: false });
    expect(l).toHaveBeenCalledTimes(1);
    store.close();
  });

  it('error sets offline but keeps the last snapshot', async () => {
    const store = make((async () => ({ ok: true, json: async () => snap(1) })) as unknown as typeof fetch);
    await flush();
    FakeES.last.emit('error');
    expect(store.current()).toEqual({ snapshot: snap(1), offline: true });
    store.close();
  });

  it('ignores malformed events, unsubscribes and closes the event source', async () => {
    const store = make((async () => ({ ok: true, json: async () => snap(1) })) as unknown as typeof fetch);
    await flush();
    FakeES.last.emit('snapshot', '{not json');
    expect(store.current().snapshot).toEqual(snap(1));
    const l = vi.fn();
    const off = store.subscribe(l);
    off();
    FakeES.last.emit('snapshot', JSON.stringify(snap(3)));
    expect(l).not.toHaveBeenCalled();
    store.close();
    expect(FakeES.last.closed).toBe(true);
  });

  it('a slow initial fetch that resolves after an SSE snapshot does not overwrite it', async () => {
    let resolve!: (v: unknown) => void;
    const slow = new Promise((r) => { resolve = r; });
    const store = make((() => slow) as unknown as typeof fetch);
    FakeES.last.emit('snapshot', JSON.stringify(snap(5)));
    resolve({ ok: true, json: async () => snap(1) });
    await flush();
    expect(store.current()).toEqual({ snapshot: snap(5), offline: false });
    store.close();
  });

  it('a late fetch failure does not set offline while SSE is healthy', async () => {
    let reject!: (e: unknown) => void;
    const slow = new Promise((_, r) => { reject = r; });
    const store = make((() => slow) as unknown as typeof fetch);
    FakeES.last.emit('snapshot', JSON.stringify(snap(5)));
    reject(new Error('late'));
    await flush();
    expect(store.current()).toEqual({ snapshot: snap(5), offline: false });
    store.close();
  });

  it('a fetch failure still sets offline when SSE has not delivered anything', async () => {
    const store = make((async () => { throw new Error('down'); }) as unknown as typeof fetch);
    await flush();
    expect(store.current().offline).toBe(true);
    store.close();
  });

  it('a 503 (server not ready yet) is not offline; the first SSE snapshot follows', async () => {
    const store = make((async () => ({ ok: false, status: 503, json: async () => ({}) })) as unknown as typeof fetch);
    await flush();
    expect(store.current()).toEqual({ snapshot: null, offline: false });
    FakeES.last.emit('snapshot', JSON.stringify(snap(4)));
    expect(store.current()).toEqual({ snapshot: snap(4), offline: false });
    store.close();
  });

  it('other HTTP errors still set offline', async () => {
    const store = make((async () => ({ ok: false, status: 500, json: async () => ({}) })) as unknown as typeof fetch);
    await flush();
    expect(store.current().offline).toBe(true);
    store.close();
  });

describe('store liveness (alive events and silence)', () => {
  /** a manual clock and interval: `advance(ms)` moves time and runs the interval callbacks that fall due */
  function clock() {
    let t = 1_000_000;
    let cb: (() => void) | undefined;
    const cleared: unknown[] = [];
    return {
      now: () => t,
      setInterval: ((fn: () => void, ms: number) => { expect(ms).toBe(CHECK_MS); cb = fn; return 42; }) as unknown as typeof setInterval,
      clearInterval: ((h: unknown) => { cleared.push(h); cb = undefined; }) as unknown as typeof clearInterval,
      advance(ms: number) { t += ms; cb?.(); },
      cleared,
      active: () => cb !== undefined,
    };
  }
  const makeLive = (c: ReturnType<typeof clock>) => createStore({
    baseUrl: 'http://x',
    EventSourceImpl: FakeES as unknown as typeof EventSource,
    fetchImpl: (async () => ({ ok: true, json: async () => snap(1) })) as unknown as typeof fetch,
    now: c.now, setInterval: c.setInterval, clearInterval: c.clearInterval,
  });
  const alive = (polledAt: number) => JSON.stringify({ polledAt });

  it('uses 30 s and a 5 s check', () => {
    expect([STALE_MS, CHECK_MS]).toEqual([30_000, 5_000]);
  });

  it('an alive with a stale polledAt makes it offline, and a fresh alive online again', async () => {
    const c = clock();
    const store = makeLive(c);
    await flush();
    expect(store.current().offline).toBe(false);
    FakeES.last.emit('alive', alive(c.now() - STALE_MS - 1));
    expect(store.current().offline).toBe(true);
    expect(store.current().snapshot).toEqual(snap(1));   // keeps what it has
    FakeES.last.emit('alive', alive(c.now() - 1000));
    expect(store.current().offline).toBe(false);
    store.close();
  });

  it('alives keep arriving but polledAt ages: offline once it is older than STALE_MS (server polls stalled)', async () => {
    const c = clock();
    const store = makeLive(c);
    await flush();
    const polledAt = c.now();
    FakeES.last.emit('alive', alive(polledAt));
    for (let i = 0; i < 6; i++) { c.advance(5000); FakeES.last.emit('alive', alive(polledAt)); }   // 30 s: not older than
    expect(store.current().offline).toBe(false);
    c.advance(5000);
    expect(store.current().offline).toBe(true);
    store.close();
  });

  it('silence for STALE_MS (no snapshot, no alive) makes it offline, re-evaluated by the timer', async () => {
    const c = clock();
    const store = makeLive(c);
    await flush();
    FakeES.last.emit('alive', alive(c.now()));
    const l = vi.fn();
    store.subscribe(l);
    c.advance(25_000);
    expect(store.current().offline).toBe(false);
    c.advance(5_000);
    expect(store.current().offline).toBe(false);   // exactly 30 s of silence
    c.advance(5_000);
    expect(store.current().offline).toBe(true);
    expect(l).toHaveBeenCalledTimes(1);
    c.advance(5_000);
    expect(l).toHaveBeenCalledTimes(1);            // no repeat notification
    // anything that arrives brings it back
    FakeES.last.emit('alive', alive(c.now()));
    expect(store.current().offline).toBe(false);
    store.close();
  });

  it('silence from the very start counts too, and a snapshot event brings it back online', async () => {
    const c = clock();
    const store = makeLive(c);
    await flush();
    c.advance(STALE_MS + 5000);
    expect(store.current().offline).toBe(true);
    FakeES.last.emit('snapshot', JSON.stringify(snap(2)));
    expect(store.current()).toEqual({ snapshot: snap(2), offline: false });
    c.advance(CHECK_MS);                           // the polledAt from the earlier time must not flip it again
    expect(store.current().offline).toBe(false);
    store.close();
  });

  it('a snapshot event counts as a sign of life even when no alive arrives', async () => {
    const c = clock();
    const store = makeLive(c);
    await flush();
    for (let i = 0; i < 10; i++) { c.advance(10_000); FakeES.last.emit('snapshot', JSON.stringify(snap(10 + i))); }
    expect(store.current().offline).toBe(false);
    store.close();
  });

  it('ignores a malformed alive', async () => {
    const c = clock();
    const store = makeLive(c);
    await flush();
    FakeES.last.emit('alive', '{nope');
    FakeES.last.emit('alive', JSON.stringify({ polledAt: 'x' }));
    expect(store.current().offline).toBe(false);
    store.close();
  });

  it('clears its timer on close, and does not start one without an event source', async () => {
    const c = clock();
    const store = makeLive(c);
    expect(c.active()).toBe(true);
    store.close();
    expect(c.cleared).toEqual([42]);
    expect(c.active()).toBe(false);
    const c2 = clock();
    const noEs = createStore({ baseUrl: 'http://x', EventSourceImpl: undefined, fetchImpl: (async () => { throw new Error('x'); }) as unknown as typeof fetch, now: c2.now, setInterval: c2.setInterval, clearInterval: c2.clearInterval });
    if (typeof EventSource === 'undefined') expect(c2.active()).toBe(false);
    noEs.close();
  });
});
});

describe('store in a browser', () => {
  it('calls the global setInterval/clearInterval with the global object as `this` (Chrome throws "Illegal invocation" otherwise)', () => {
    // Browsers require `this` to be the window for setInterval/clearInterval; Node does not care, so emulate the check.
    const realSet = globalThis.setInterval;
    const realClear = globalThis.clearInterval;
    const strict = <T extends (...a: never[]) => unknown>(fn: T) => function (this: unknown, ...args: Parameters<T>) {
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      return fn(...args);
    };
    vi.stubGlobal('setInterval', strict(realSet));
    vi.stubGlobal('clearInterval', strict(realClear));
    class FakeES { addEventListener() {} close() {} }
    try {
      const s = createStore({ baseUrl: '', EventSourceImpl: FakeES as unknown as typeof EventSource, fetchImpl: () => new Promise(() => {}) });
      s.close();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
