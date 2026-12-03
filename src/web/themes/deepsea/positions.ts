import { layoutBands, type BandCell } from '../../layout/bands.js';
import type { Point, Rect } from '../../layout/geom.js';
import type { Viewport } from '../../layout/viewport.js';
import type { Scene, SceneAgent } from '../theme.js';

/** Where an agent lives in the deep sea. `waiting` is fresh waiting only; parked agents rest on the floor. */
export type DeepSeaZone = 'waiting' | 'working' | 'idle' | 'parked';

/** Vertical bands as fractions of the view height, top to bottom. */
export const DEEPSEA_BANDS: Record<DeepSeaZone, [number, number]> = {
  waiting: [0.08, 0.26],
  working: [0.31, 0.73],
  idle: [0.79, 0.9],
  parked: [0.9, 0.97],
};

/** Side margin of the band area, as a fraction of the view width. */
export const SIDE_MARGIN = 0.05;

export function zoneOf(a: Pick<SceneAgent, 'state' | 'parked'>): DeepSeaZone {
  if (a.state === 'waiting') return a.parked ? 'parked' : 'waiting';
  return a.state;
}

/** The area the bands span: the full height and the width minus a margin on each side. */
export function seaArea(v: Viewport): Rect {
  return { x: v.w * SIDE_MARGIN, y: 0, w: v.w * (1 - 2 * SIDE_MARGIN), h: v.h };
}

/**
 * One grid cell per live agent (leaving agents are left out: they fade where they are). Within a band the
 * agents are ordered by project (first appearance), then by first appearance, so a project's jellies sit together
 * and the order is stable. `x, y` is the cell centre.
 */
export function deepSeaLayout(scene: Scene, v: Viewport): Map<string, BandCell> {
  const projectIndex = new Map<string, number>();
  scene.projects.forEach((p, i) => projectIndex.set(p.name, i));
  const groups: Record<DeepSeaZone, SceneAgent[]> = { waiting: [], working: [], idle: [], parked: [] };
  for (const a of scene.agents) if (a.leavingSince === undefined) groups[zoneOf(a)].push(a);
  const ids: Record<string, string[]> = {};
  for (const zone of Object.keys(groups) as DeepSeaZone[]) {
    const list = groups[zone]
      .map((a, i) => ({ a, i, p: projectIndex.get(a.project) ?? 0 }))
      .sort((x, y) => x.p - y.p || x.i - y.i);
    ids[zone] = list.map((e) => e.a.id);
  }
  return layoutBands(ids, DEEPSEA_BANDS, seaArea(v));
}

/** Target point (cell centre) per live agent. Leaving agents get no target. */
export function deepSeaTargets(scene: Scene, v: Viewport): Map<string, Point> {
  return deepSeaLayout(scene, v);
}
