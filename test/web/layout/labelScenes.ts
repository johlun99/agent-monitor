// Seeded label scenes shared by the placeLabels tests and the "unchanged without fixed" baseline
// (labels.baseline.json, recorded from the implementation before `fixed` existed).
import type { LabelRequest } from '../../../src/web/layout/labels.js';
import { VIEWPORTS } from '../../../src/web/layout/viewport.js';
import type { Rect } from '../../../src/web/layout/geom.js';

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// `spread` < 1 clusters the anchors in a centered sub-rect, forcing collisions.
export function makeReqs(n: number, bounds: Rect, seed: number, spread = 1): LabelRequest[] {
  const r = mulberry32(seed);
  const ox = bounds.x + (bounds.w * (1 - spread)) / 2, oy = bounds.y + (bounds.h * (1 - spread)) / 2;
  return Array.from({ length: n }, (_, i) => ({
    id: `a${i}`,
    anchor: { x: ox + r() * bounds.w * spread, y: oy + r() * bounds.h * spread },
    w: 60 + Math.floor(r() * 140),
    h: 16,
    taskH: 14,
    priority: r() < 0.2 ? 100 : Math.floor(r() * 50),
  }));
}

/** Obstacle-style requests (priority 1000, no task line), as the themes sent them before `fixed`. */
function makeObstacleReqs(n: number, bounds: Rect, seed: number): LabelRequest[] {
  const r = mulberry32(seed);
  return Array.from({ length: n }, (_, i) => ({
    id: `#o${i}`,
    anchor: { x: bounds.x + r() * bounds.w, y: bounds.y + r() * bounds.h },
    w: 20 + Math.floor(r() * 120),
    h: 20 + Math.floor(r() * 120),
    taskH: 0,
    priority: 1000,
  }));
}

export interface BaselineScene { name: string; bounds: Rect; reqs: LabelRequest[] }

/** The scenes the baseline was recorded for: every view × a sparse and a dense mix, with and without obstacles. */
export function baselineScenes(): BaselineScene[] {
  const out: BaselineScene[] = [];
  for (const [name, vp] of Object.entries(VIEWPORTS)) {
    const bounds = { x: 0, y: 0, w: vp.w, h: vp.h };
    for (const [n, seed, spread] of [[12, 11, 1], [24, 12, 0.3], [45, 13, 0.1]] as const) {
      out.push({ name: `${name} × ${n}, spread ${spread}`, bounds, reqs: makeReqs(n, bounds, seed, spread) });
      const obstacles = makeObstacleReqs(Math.ceil(n / 2), bounds, seed + 100);
      out.push({ name: `${name} × ${n}, spread ${spread}, obstacles`, bounds, reqs: [...obstacles, ...makeReqs(n, bounds, seed, spread)] });
    }
  }
  return out;
}
