import { FADE_OUT_MS, type Agent, type Usage } from '../shared/model.js';
import { projectHue } from '../shared/color.js';
import type { Scene, SceneAgent } from './themes/theme.js';

export interface SceneBuilder {
  /** `snapshot` is null until the first one has arrived: the scene is then empty and `loading` (unless offline). */
  build(snapshot: { at: number; agents: Agent[]; usage?: Usage } | null, offline: boolean, now: number, usagePanel?: boolean): Scene;
}

/** Derives transitions (in / out / state change) from successive snapshots. Stateful, so one per window. */
export function createSceneBuilder(): SceneBuilder {
  const known = new Map<string, SceneAgent>();   // insertion order = first appearance
  const projectOrder: string[] = [];

  return {
    build(snapshot, offline, now, usagePanel = true) {
      const present = new Set<string>();
      for (const a of snapshot?.agents ?? []) {
        present.add(a.id);
        const prev = known.get(a.id);
        let next: SceneAgent;
        if (!prev || prev.leavingSince !== undefined) {
          next = { ...a, hue: projectHue(a.project), appearedAt: now, stateChangedAt: now };
        } else if (prev.state !== a.state) {
          next = { ...a, hue: prev.hue, appearedAt: prev.appearedAt, stateChangedAt: now, prevState: prev.state };
        } else {
          next = { ...a, hue: prev.hue, appearedAt: prev.appearedAt, stateChangedAt: prev.stateChangedAt, prevState: prev.prevState };
        }
        known.set(a.id, next);
        if (!projectOrder.includes(a.project)) projectOrder.push(a.project);
      }
      for (const [id, a] of known) {
        if (present.has(id)) continue;
        const since = a.leavingSince ?? now;
        if (now - since >= FADE_OUT_MS) known.delete(id);
        else known.set(id, { ...a, leavingSince: since });
      }

      const agents = [...known.values()];
      const counts = { working: 0, waiting: 0, parked: 0, idle: 0 };
      for (const a of agents) {
        if (a.leavingSince !== undefined) continue;
        if (a.state === 'waiting') counts[a.parked ? 'parked' : 'waiting']++;
        else counts[a.state]++;
      }
      const projects = projectOrder
        .map((name) => ({ name, hue: projectHue(name), agentIds: agents.filter((a) => a.project === name).map((a) => a.id) }))
        .filter((p) => p.agentIds.length > 0);
      return { now, offline, loading: snapshot === null && !offline, agents, counts, projects, usage: snapshot?.usage, usagePanel };
    },
  };
}
