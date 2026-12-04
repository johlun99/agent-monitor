import { PARKED_AFTER_MS, type Agent, type AgentState, type Snapshot, type SubAgent, type Usage, type UsageBucket } from '../shared/model.js';

export const SIM_STEP_MS = 3000;

// Same eight projects, tasks and tools as the concept mockup (docs/superpowers/mockups/koncept-v2.html).
const PROJECTS = ['nordic-shop', 'summer-site', 'ai-monitor', 'studio-web', 'dev-env', 'commerce-sync', 'reviews-sync', 'dashboard'];
const WORK = ['Redigerar Sync.php', 'Läser sessions/', 'Kör npm test', 'Söker i koden', 'Skriver tester', 'Kör git diff', 'Planerar', 'Läser docs', 'Bygger', 'Granskar diff'];
const WAIT = ['Väntar: Firebase-nyckel?', 'Väntar: godkänn planen', 'Vill köra: git push', 'Fråga: 1, 2 eller 3?'];
const TOOLS: [string, string][] = [
  ['Read', 'src/sync/Client.ts'], ['Edit', 'api/Sync.php'], ['Bash', 'npm test'], ['Grep', '"needsInput"'],
  ['Read', '~/.claude/sessions/*.json'], ['Bash', 'git diff --stat'], ['WebSearch', '"canvas bloom"'],
  ['Edit', 'tests/sync.test.ts'], ['Task', 'spawn reviewer'], ['Glob', '**/*.jsonl'],
];
const SUBS = ['Granskar diff', 'Skriver tester', 'Söker i koden', 'Läser docs'];
const MIN = 60_000;
const HOUR = 60 * MIN;

function mulberry(seed: number): () => number {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable hash of integers to [0, 1): the usage numbers must not draw from the agents' random stream. */
function hash01(...xs: number[]): number {
  let h = 0x811c9dc5;
  for (const x of xs) h = Math.imul(h ^ (x | 0), 0x01000193) ^ (h >>> 13);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const BURN_BUCKET_MS = 5 * MIN;
const BURN_BUCKETS = 60;
const TOKENS_MIN = 300;
const TOKENS_MAX = 8000;

/**
 * Fake agents that change state every 3 s. Deterministic for a given seed: the result depends only on
 * (seed, count, start) and the sequence of steps, never on wall-clock time or Math.random.
 * `snapshot` expects non-decreasing `now`.
 */
export function createSimulator(o: { count: number; seed: number; start: number }): { snapshot(now: number): Snapshot } {
  const n = Math.max(0, Math.floor(o.count));
  const r = mulberry(o.seed * 101 + 7);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const projectCount = n <= 5 ? 3 : n <= 12 ? 5 : 8;
  const fresh = n <= 5 ? 1 : n <= 12 ? 2 : 3;                    // freshly waiting at start
  const parkedCount = n >= 30 ? 2 : n >= 12 ? 1 : 0;

  const pinned = new Set<number>();    // never churned: the sub-agent anchor and the parked agents
  const perProject: Record<string, number> = {};
  const agents: Agent[] = [];

  const setState = (a: Agent, state: AgentState, now: number, parkedAge = false) => {
    a.state = state;
    a.parked = false;
    a.waitingFor = undefined;
    a.waitingSince = undefined;
    a.activity = undefined;
    a.subagents = [];
    a.lastActivityAt = now;
    if (state === 'working') {
      const [tool, target] = pick(TOOLS);
      a.activity = { tool, target, at: now };
      const k = Math.floor(r() * r() * 4);
      a.subagents = Array.from({ length: k }, (_, j): SubAgent => ({ id: `${a.id}-s${j}`, description: pick(SUBS), active: r() < 0.7 }));
    } else if (state === 'waiting') {
      a.waitingFor = pick(WAIT);
      a.waitingSince = parkedAge ? now - PARKED_AFTER_MS - (1 + Math.floor(r() * 10)) * HOUR : now - Math.floor(r() * 20) * MIN;
      a.parked = parkedAge;
    }
  };

  for (let i = 0; i < n; i++) {
    const project = PROJECTS[i < projectCount ? i : Math.floor(r() * projectCount)];
    perProject[project] = (perProject[project] ?? 0) + 1;
    const a: Agent = {
      id: `sim-${i}`, source: 'claude-code',
      name: perProject[project] > 1 ? `${project} #${perProject[project]}` : project,
      project, cwd: `/Users/sim/${project}`, kind: 'interactive', state: 'working',
      parked: false, hasProcess: true, subagents: [],
      startedAt: o.start - (1 + Math.floor(r() * 6)) * HOUR, lastActivityAt: o.start,
    };
    const isParked = parkedCount > 0 && i > fresh && i <= fresh + parkedCount;
    let state: AgentState;
    if (parkedCount > 0 && i === 0) state = 'working';
    else if (isParked || (i >= 1 && i <= fresh)) state = 'waiting';
    else state = i === n - 1 || r() < 0.2 ? 'idle' : 'working';
    setState(a, state, o.start, isParked);
    if (parkedCount > 0 && i === 0) {   // guaranteed sub-agents, kept for the whole run
      a.subagents = [
        { id: `${a.id}-s0`, description: pick(SUBS), active: true },
        { id: `${a.id}-s1`, description: pick(SUBS), active: false },
      ];
    }
    if (isParked || (parkedCount > 0 && i === 0)) pinned.add(i);
    agents.push(a);
  }

  let step = 0;
  const churn = (now: number) => {
    const candidates = agents.map((_, i) => i).filter((i) => !pinned.has(i));
    if (!candidates.length) return;
    const a = agents[candidates[Math.floor(r() * candidates.length)]];
    const waiting = agents.filter((x) => x.state === 'waiting' && !x.parked).length;
    // working -> waiting (at most 4 fresh waiters at once) or idle; anything else -> working. Always a real change.
    const next: AgentState = a.state === 'working' ? (waiting < 4 && r() < 0.45 ? 'waiting' : 'idle') : 'working';
    setState(a, next, now);
  };

  // Usage: its own hash-based randomness, so adding it did not change the agents' sequence.
  const sid = o.seed;
  const sessionPct = 20 + Math.floor(hash01(sid, 1) * 76);                 // 20–95
  const weekPct = 5 + Math.floor(hash01(sid, 2) * 56);                     // 5–60
  const sessionLeftMs = (1 + hash01(sid, 3) * 3.5) * HOUR;                 // reset 1–4.5 h after start
  const weekLeftMs = (1 + hash01(sid, 4) * 5) * 24 * HOUR;
  const SESSION_PACE_PCT_PER_H = 4 + hash01(sid, 5) * 36;                 // 4–40 %/h
  const WEEK_MS = 7 * 24 * HOUR;
  // Agents pick a base rate once; it wobbles a little per step but stays in range.
  const baseRate = (i: number) => TOKENS_MIN + Math.floor(hash01(sid, 10, i) * (TOKENS_MAX - TOKENS_MIN));
  const rateAt = (i: number, stepNo: number) => {
    const wobble = 1 + (hash01(sid, 11, i, stepNo) - 0.5) * 0.3;
    return Math.min(TOKENS_MAX, Math.max(TOKENS_MIN, Math.round(baseRate(i) * wobble)));
  };

  const usageAt = (now: number, rates: number[]): Usage => {
    const sessionResetsAt = o.start + sessionLeftMs;
    const weekResetsAt = o.start + weekLeftMs;
    const nowPerMin = rates.reduce((t, x) => t + x, 0);
    const top = rates.map((tokensPerMin, i) => ({ agentId: agents[i].id, tokensPerMin }))
      .filter((t) => t.tokensPerMin > 0).sort((a, b) => b.tokensPerMin - a.tokensPerMin).slice(0, 5);
    const lastBucket = Math.floor(now / BURN_BUCKET_MS);
    const buckets: UsageBucket[] = [];
    for (let b = lastBucket - BURN_BUCKETS + 1; b <= lastBucket; b++) {
      const byProject: Record<string, number> = {};
      for (let p = 0; p < projectCount; p++) {
        const v = Math.round(hash01(sid, 20, p, b) * 4000 * (0.4 + hash01(sid, 21, p)));
        if (v > 0) byProject[PROJECTS[p]] = v;
      }
      buckets.push({ at: b * BURN_BUCKET_MS, byProject });
    }
    // The session fills at a seeded pace (percent per hour); it hits 100 % before the reset if that comes first.
    const leftMs = Math.max(0, sessionResetsAt - now);
    const hoursToFull = (100 - sessionPct) / SESSION_PACE_PCT_PER_H;
    const beforeReset = hoursToFull * HOUR < leftMs;
    const hitsAt = beforeReset ? now + hoursToFull * HOUR : undefined;
    return {
      limits: {
        session: { pct: sessionPct, resetsAt: sessionResetsAt },
        week: { pct: weekPct, resetsAt: weekResetsAt, evenPacePct: Math.min(100, Math.max(0, Math.round(100 * (1 - (weekResetsAt - now) / WEEK_MS)))) },
        updatedAt: now, stale: false,
        projection: { ratePerHour: SESSION_PACE_PCT_PER_H, hitsAt, beforeReset },
      },
      burn: { bucketMs: BURN_BUCKET_MS, buckets, nowPerMin },
      top,
    };
  };

  return {
    snapshot(now) {
      const due = Math.floor(Math.max(0, now - o.start) / SIM_STEP_MS);
      while (step < due) {
        step++;
        churn(o.start + step * SIM_STEP_MS);
      }
      // parked is derived from the 8 h rule so it stays right as time passes
      const rates = agents.map((a, i) => (a.state === 'working' ? rateAt(i, step) : 0));
      return {
        at: now,
        agents: agents.map((a, i) => structuredClone({
          ...a,
          parked: a.state === 'waiting' && a.waitingSince !== undefined && now - a.waitingSince >= PARKED_AFTER_MS,
          tokensPerMin: rates[i] > 0 ? rates[i] : undefined,
        })),
        usage: usageAt(now, rates),
      };
    },
  };
}
