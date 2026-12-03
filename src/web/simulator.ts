import { PARKED_AFTER_MS, type Agent, type AgentState, type Snapshot, type SubAgent } from '../shared/model.js';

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

  return {
    snapshot(now) {
      const due = Math.floor(Math.max(0, now - o.start) / SIM_STEP_MS);
      while (step < due) {
        step++;
        churn(o.start + step * SIM_STEP_MS);
      }
      // parked is derived from the 8 h rule so it stays right as time passes
      return {
        at: now,
        agents: agents.map((a) => structuredClone({
          ...a,
          parked: a.state === 'waiting' && a.waitingSince !== undefined && now - a.waitingSince >= PARKED_AFTER_MS,
        })),
      };
    },
  };
}
