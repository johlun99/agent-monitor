import type { Usage } from '../../shared/model.js';
import { createLimitsReader } from './limits.js';
import { createTokenTracker, type TokenTracker } from './tokens.js';

export interface UsageState { usage: Usage; perAgent: Map<string, number> }

export interface UsageServiceOptions {
  projectsDir: string;
  dataDir: string;
  now?: () => number;
  stepMs?: number;
  recomputeMs?: number;
  /** Injection points for tests. */
  tracker?: Pick<TokenTracker, 'step' | 'perSession' | 'buckets' | 'nowPerMin'>;
  limits?: { read(now: number): Promise<Usage['limits']> };
}

const BUCKET_MS = 300_000;
const BUCKET_COUNT = 60;

/**
 * Owns its own interval loop, so a slow or hung tracker never touches the hub's poll (and with that
 * the watchdog). The computed state is replaced at most every `recomputeMs`; in between `current()`
 * returns the same object.
 */
export function createUsageService(o: UsageServiceOptions) {
  const now = o.now ?? Date.now;
  const stepMs = o.stepMs ?? 1000;
  const recomputeMs = o.recomputeMs ?? 5000;
  const tracker = o.tracker ?? createTokenTracker({ projectsDir: o.projectsDir, now });
  const limits = o.limits ?? createLimitsReader(o.dataDir);
  let state: UsageState | undefined;
  let computedAt = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setInterval> | undefined;
  let stepping = false;
  let computing = false;

  async function runStep(): Promise<void> {
    if (stepping) return;
    stepping = true;
    try { await tracker.step(); } catch { /* keep the last numbers */ } finally { stepping = false; }
  }

  async function recompute(): Promise<void> {
    if (computing || now() - computedAt < recomputeMs) return;
    computing = true;
    try {
      const t = now();
      let lim: Usage['limits'];
      try { lim = await limits.read(t); } catch { lim = undefined; }
      const usage: Usage = {
        burn: { bucketMs: BUCKET_MS, buckets: tracker.buckets(t, BUCKET_MS, BUCKET_COUNT), nowPerMin: tracker.nowPerMin(t) },
        top: [],
      };
      if (lim) usage.limits = lim;
      state = { usage, perAgent: tracker.perSession(t) };
      computedAt = t;
    } catch { /* keep the previous state */ } finally { computing = false; }
  }

  function tick(): void {
    void runStep();
    void recompute();
  }

  return {
    start(): void {
      if (timer) return;
      tick();
      timer = setInterval(tick, stepMs);
    },
    stop(): void {
      if (timer) clearInterval(timer);
      timer = undefined;
    },
    current(): UsageState | undefined {
      return state;
    },
  };
}

export type UsageService = ReturnType<typeof createUsageService>;
