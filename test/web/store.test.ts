import { describe, it, expect, vi } from 'vitest';
import { createStore } from '../../src/web/store.js';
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
});
