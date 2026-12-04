import { watch, type FSWatcher } from 'node:fs';
import { basename } from 'node:path';
import type { Snapshot, Usage } from '../shared/model.js';
import type { Source } from './sources/source.js';

export interface SnapshotHubOptions {
  source: Source;
  pollMs?: number;
  debounceMs?: number;
  now?: () => number;
  /** Supplies tokens per minute and the usage block. Read synchronously; never awaited by the poll. */
  usage?: { current(): { usage: Usage; perAgent: Map<string, number> } | undefined };
}

const TOP_COUNT = 4;

export function createSnapshotHub(o: SnapshotHubOptions) {
  const pollMs = o.pollMs ?? 1000;
  const debounceMs = o.debounceMs ?? 150;
  const now = o.now ?? Date.now;
  let snapshot: Snapshot = { at: now(), agents: [] };
  /** When the most recent poll finished, success or failure. Unlike `snapshot.at` (which moves only when the agent list changes) this is liveness. */
  let polledAt = now();
  /** The first poll attempt has finished (succeeded or thrown): until then `snapshot` is a placeholder, not "0 agents". */
  let isReady = false;
  let lastKey: string | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let watchers: FSWatcher[] = [];
  let running = false;
  const listeners = new Set<(s: Snapshot) => void>();

  let polling = false;

  async function poll(): Promise<void> {
    if (polling) return;
    polling = true;
    let next: Snapshot | undefined;
    try {
      const raw = await o.source.snapshot();
      if (running) {
        let agents = raw;
        let usage: Usage | undefined;
        const st = o.usage?.current();
        if (st) {
          agents = raw.map((a) => {
            const t = st.perAgent.get(a.id);
            return t === undefined ? a : { ...a, tokensPerMin: t };
          });
          const top = agents
            .filter((a) => a.hasProcess && a.tokensPerMin !== undefined)
            .sort((a, b) => b.tokensPerMin! - a.tokensPerMin!)
            .slice(0, TOP_COUNT)
            .map((a) => ({ agentId: a.id, tokensPerMin: a.tokensPerMin! }));
          usage = { ...st.usage, top };
        }
        // The key covers usage too, otherwise limit and burn updates would never be broadcast.
        const key = JSON.stringify({ agents, usage });
        if (key !== lastKey) {
          lastKey = key;
          next = usage ? { at: now(), agents, usage } : { at: now(), agents };
        }
      }
    } catch {
      // Behåll senaste snapshot. Misslyckas redan första försöket blir den tomma snapshoten ett riktigt
      // resultat, så att sidan lämnar "laddar" och visar sitt vanliga tomma läge i stället för att hänga.
      if (running && !isReady) {
        lastKey = JSON.stringify({ agents: [] });
        next = { at: now(), agents: [] };
      }
    } finally {
      polling = false;
      polledAt = now();
    }
    if (!next) return;
    snapshot = next;
    isReady = true;
    for (const l of [...listeners]) {
      try {
        l(next);
      } catch {
        // en lyssnare får inte stoppa de andra
      }
    }
  }

  function scheduleDebounced(): void {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined;
      void poll();
    }, debounceMs);
  }

  return {
    start(): void {
      if (running) return;
      running = true;
      void poll();
      pollTimer = setInterval(() => void poll(), pollMs);
      for (const p of o.source.watchPaths()) {
        try {
          const w = watch(p, { recursive: basename(p) === 'projects' }, scheduleDebounced);
          w.on('error', () => {});
          watchers.push(w);
        } catch {
          // saknad sökväg eller ej stödd: pollningen täcker
        }
      }
    },
    stop(): void {
      running = false;
      if (pollTimer) clearInterval(pollTimer);
      if (debounceTimer) clearTimeout(debounceTimer);
      pollTimer = debounceTimer = undefined;
      for (const w of watchers) w.close();
      watchers = [];
    },
    current(): Snapshot {
      return snapshot;
    },
    lastPollAt(): number {
      return polledAt;
    },
    ready(): boolean {
      return isReady;
    },
    subscribe(l: (s: Snapshot) => void): () => void {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

export type SnapshotHub = ReturnType<typeof createSnapshotHub>;
