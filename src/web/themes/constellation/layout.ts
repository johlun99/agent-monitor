// Which system and orbit each live agent gets: one grid cell per project, orbiting members on the orbits in
// order of first appearance, parked members at fixed spots on the far orbit.
import type { Viewport } from '../../layout/viewport.js';
import type { Scene, SceneAgent } from '../theme.js';
import { lookOf, parkAngle, type Slot } from './state.js';
import { constellationLayout, type SystemGeometry } from './system.js';

export interface SystemPlan { name: string; hue: number; geo: SystemGeometry; parked: number }

/**
 * Plans every project with at least one live agent (leaving agents are left out: they fade where they are),
 * in the scene's stable project order. Returns the systems and a slot per live agent.
 */
export function planConstellation(scene: Scene, v: Viewport): { systems: SystemPlan[]; slots: Map<string, Slot> } {
  const live = new Map<string, SceneAgent>();
  for (const a of scene.agents) if (a.leavingSince === undefined) live.set(a.id, a);
  const groups: { name: string; hue: number; orbiting: string[]; parked: string[] }[] = [];
  for (const p of scene.projects) {
    const orbiting: string[] = [];
    const parked: string[] = [];
    for (const id of p.agentIds) {
      const a = live.get(id);
      if (a) (lookOf(a) === 'parked' ? parked : orbiting).push(id);
    }
    if (orbiting.length + parked.length > 0) groups.push({ name: p.name, hue: p.hue, orbiting, parked });
  }
  const geos = constellationLayout(groups.map((g) => ({ name: g.name, members: g.orbiting.length })), v);
  const slots = new Map<string, Slot>();
  const systems: SystemPlan[] = [];
  for (const gr of groups) {
    const geo = geos.get(gr.name)!;
    gr.orbiting.forEach((id, k) => slots.set(id, { k, orbit: geo.orbits[k], parkAngle: undefined }));
    gr.parked.forEach((id, i) => slots.set(id, { k: 0, orbit: geo.farOrbit, parkAngle: parkAngle(i, gr.parked.length) }));
    systems.push({ name: gr.name, hue: gr.hue, geo, parked: gr.parked.length });
  }
  return { systems, slots };
}
