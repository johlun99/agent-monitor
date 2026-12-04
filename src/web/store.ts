import type { Snapshot } from '../shared/model.js';

export interface StoreState { snapshot: Snapshot | null; offline: boolean }
export interface Store {
  current(): StoreState;
  subscribe(l: () => void): () => void;
  close(): void;
}
export interface StoreOptions {
  baseUrl: string;
  EventSourceImpl?: typeof EventSource;
  fetchImpl?: typeof fetch;
  /** Clock and timers, injectable for tests. */
  now?: () => number;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
}

/** The server's poll (`alive.polledAt`) or any server event older than this counts as offline. */
export const STALE_MS = 30_000;
/** How often staleness is re-evaluated: silence produces no event to evaluate on. */
export const CHECK_MS = 5_000;

export function createStore(o: StoreOptions): Store {
  let state: StoreState = { snapshot: null, offline: false };
  const listeners = new Set<() => void>();
  let closed = false;
  let es: EventSource | undefined;
  let gotLive = false;      // an SSE snapshot has arrived: it is newer than anything the initial fetch can return
  let liveHealthy = false;  // SSE delivered and has not errored since
  const now = o.now ?? Date.now;
  let lastEventAt = now();  // the last SSE event of any kind (snapshot or alive), or the start
  let polledAt: number | undefined;  // the newest `alive.polledAt`: when the server's latest poll finished

  const set = (next: StoreState) => {
    if (next.snapshot === state.snapshot && next.offline === state.offline) return;
    state = next;
    listeners.forEach((l) => l());
  };
  const onSnapshot = (snapshot: Snapshot) => set({ snapshot, offline: false });
  const onOffline = () => set({ snapshot: state.snapshot, offline: true });
  const onLiveSnapshot = (snapshot: Snapshot) => {
    gotLive = true; liveHealthy = true;
    lastEventAt = now();
    polledAt = lastEventAt;   // a snapshot is the product of a poll that just finished
    onSnapshot(snapshot);
  };
  const isStale = () => now() - lastEventAt > STALE_MS || (polledAt !== undefined && now() - polledAt > STALE_MS);
  const onAlive = (at: number) => {
    lastEventAt = now();
    polledAt = Math.max(polledAt ?? at, at);
    if (isStale()) onOffline();
    else set({ snapshot: state.snapshot, offline: false });
  };
  const onLiveError = () => { liveHealthy = false; onOffline(); };

  const doFetch = o.fetchImpl ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);
  if (doFetch) {
    doFetch(`${o.baseUrl}/api/snapshot`)
      .then((r) => {
        if (r.status === 503) return undefined;   // the server has not finished its first poll; SSE brings it
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<Snapshot>;
      })
      .then((s) => { if (s && !closed && !gotLive) onSnapshot(s); })
      .catch(() => { if (!closed && !liveHealthy) onOffline(); });
  }

  const ES = o.EventSourceImpl ?? (typeof EventSource === 'function' ? EventSource : undefined);
  if (ES) {
    es = new ES(`${o.baseUrl}/events`);
    es.addEventListener('snapshot', (e) => {
      try { onLiveSnapshot(JSON.parse((e as MessageEvent<string>).data) as Snapshot); } catch { /* ignore malformed event */ }
    });
    es.addEventListener('alive', (e) => {
      try {
        const at = (JSON.parse((e as MessageEvent<string>).data) as { polledAt?: unknown }).polledAt;
        if (typeof at === 'number' && Number.isFinite(at)) onAlive(at);
      } catch { /* ignore malformed event */ }
    });
    es.addEventListener('error', onLiveError);   // EventSource reconnects by itself
  }

  // A stalled server sends no events that could be evaluated, so look at the clock too.
  // Called as plain functions: a browser's setInterval/clearInterval throw "Illegal invocation" when `this` is not the window.
  const setTimer = o.setInterval ?? setInterval;
  const clearTimer = o.clearInterval ?? clearInterval;
  const timers = { set: (fn: () => void, ms: number) => setTimer(fn, ms), clear: (id: ReturnType<typeof setInterval>) => clearTimer(id) };
  const checkTimer = es ? timers.set(() => { if (!closed && isStale()) onOffline(); }, CHECK_MS) : undefined;

  return {
    current: () => state,
    subscribe(l) { listeners.add(l); return () => { listeners.delete(l); }; },
    close() {
      closed = true;
      if (checkTimer !== undefined) timers.clear(checkTimer);
      es?.close();
      listeners.clear();
    },
  };
}
