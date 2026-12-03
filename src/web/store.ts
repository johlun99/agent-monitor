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
}

export function createStore(o: StoreOptions): Store {
  let state: StoreState = { snapshot: null, offline: false };
  const listeners = new Set<() => void>();
  let closed = false;
  let es: EventSource | undefined;
  let gotLive = false;      // an SSE snapshot has arrived: it is newer than anything the initial fetch can return
  let liveHealthy = false;  // SSE delivered and has not errored since

  const set = (next: StoreState) => {
    if (next.snapshot === state.snapshot && next.offline === state.offline) return;
    state = next;
    listeners.forEach((l) => l());
  };
  const onSnapshot = (snapshot: Snapshot) => set({ snapshot, offline: false });
  const onOffline = () => set({ snapshot: state.snapshot, offline: true });
  const onLiveSnapshot = (snapshot: Snapshot) => { gotLive = true; liveHealthy = true; onSnapshot(snapshot); };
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
    es.addEventListener('error', onLiveError);   // EventSource reconnects by itself
  }

  return {
    current: () => state,
    subscribe(l) { listeners.add(l); return () => { listeners.delete(l); }; },
    close() { closed = true; es?.close(); listeners.clear(); },
  };
}
