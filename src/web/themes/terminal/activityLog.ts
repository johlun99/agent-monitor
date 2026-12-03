import type { AgentState } from '../../../shared/model.js';
import type { Scene, SceneAgent } from '../theme.js';

export type LogKind = 'tool' | 'wait' | 'resume' | 'done' | 'join' | 'exit';

/** One line of the live log. `verb` is the tool for `tool` lines (e.g. `Read`, `Asana · get_task`), else a keyword. */
export interface LogLine { at: number; agentId: string; name: string; hue: number; kind: LogKind; verb: string; target: string }

export interface ActivityLog {
  /** Diffs `scene` against the previous one and appends the lines it implies. Cheap when nothing changed. */
  ingest(scene: Scene): void;
  /** Oldest first, at most `max`. The array is reused: read it, do not keep or change it. */
  lines(): readonly LogLine[];
  /** Ids the log keeps per-agent state for (for tests). */
  trackedIds(): string[];
}

/** Keywords for the lines that are not tool calls. */
export const LOG_VERB: Record<Exclude<LogKind, 'tool'>, string> = {
  wait: 'WAIT', resume: 'RESUME', done: 'DONE', join: 'JOIN', exit: 'EXIT',
};

/** Empty scenes for this long at the start still count as "not loaded yet" (see createActivityLog). */
export const BASELINE_MS = 3000;

interface Seen { state: AgentState; parked: boolean; at: number; leaving: boolean; tick: number }

/**
 * The live log, derived client-side from successive scenes:
 * - `activity.at` changed → `tool` (verb = the tool, target = its target or ''),
 * - a change into `waiting` that is not parked → `wait` with `waitingFor`,
 * - `waiting → working` → `resume`, anything `→ idle` → `done`,
 * - an agent not seen before (or back after leaving) → `join`, `leavingSince` set → `exit` (once).
 * The first scene with agents is the baseline: it gives the current tool of each working agent and a `wait` line for
 * each fresh waiting one (at `waitingSince`), sorted by time, but no `join` lines (those agents were already running). Empty scenes before it count as
 * "data not loaded yet" for BASELINE_MS after the first online scene that is not `loading`; after that, new agents `join`.
 * Lines past `max` drop the oldest.
 */
export function createActivityLog(max = 200): ActivityLog {
  const out: LogLine[] = [];
  const seen = new Map<string, Seen>();
  let tick = 0;
  let primed = false;
  let firstNow: number | undefined;

  const push = (a: SceneAgent, kind: LogKind, at: number, verb: string, target: string) => {
    out.push({ at, agentId: a.id, name: a.name, hue: a.hue, kind, verb, target });
    if (out.length > max) out.splice(0, out.length - max);
  };
  const tool = (a: SceneAgent) => push(a, 'tool', a.activity!.at, a.activity!.tool, a.activity!.target ?? '');
  const wait = (a: SceneAgent, at: number) => push(a, 'wait', at, LOG_VERB.wait, a.waitingFor ?? 'Väntar på dig');

  return {
    ingest(scene) {
      tick++;
      const now = scene.now;
      if (!scene.offline && !scene.loading) firstNow ??= now;
      if (!primed && firstNow !== undefined && now - firstNow >= BASELINE_MS) primed = true;
      const baseline = !primed;
      const from = out.length;
      for (const a of scene.agents) {
        const leaving = a.leavingSince !== undefined;
        const at = a.activity?.at ?? -1;
        let s = seen.get(a.id);
        if (!s || (s.leaving && !leaving)) {
          if (leaving) continue;   // never seen alive: nothing to report
          if (primed) push(a, 'join', now, LOG_VERB.join, a.project);
          if (a.activity) tool(a);
          // seeded at its real time: the baseline shows what was already going on, in time order (sorted below)
          if (a.state === 'waiting' && !a.parked) wait(a, primed ? now : a.waitingSince ?? a.stateChangedAt);
          s = { state: a.state, parked: a.parked, at, leaving: false, tick };
          seen.set(a.id, s);
          continue;
        }
        s.tick = tick;
        if (leaving) {
          if (!s.leaving) push(a, 'exit', a.leavingSince!, LOG_VERB.exit, '');
          s.leaving = true;
          continue;
        }
        if (a.state !== s.state) {
          if (a.state === 'waiting' && !a.parked) wait(a, now);
          else if (a.state === 'idle') push(a, 'done', now, LOG_VERB.done, '');
          else if (a.state === 'working' && s.state === 'waiting') push(a, 'resume', now, LOG_VERB.resume, '');
        }
        if (at !== s.at && a.activity) tool(a);
        s.state = a.state;
        s.parked = a.parked;
        s.at = at;
      }
      for (const [id, s] of seen) if (s.tick !== tick) seen.delete(id);
      if (baseline && out.length - from > 1) {
        const seeded = out.splice(from).sort((p, q) => p.at - q.at);   // stable: ties keep scene order
        out.push(...seeded);
      }
      if (scene.agents.length > 0) primed = true;
    },
    lines: () => out,
    trackedIds: () => [...seen.keys()],
  };
}
