// Checks that a theme's labels stay off its obstacles. The theme tests mock `shared/labels.js` so every
// `placeWithFallback` call is recorded, then drive the theme through sim 24 in every view.
import type { Rect } from '../../src/web/layout/geom.js';
import type { LabelPlacement, LabelRequest } from '../../src/web/layout/labels.js';
import { ALWAYS_VISIBLE_PRIORITY } from '../../src/web/layout/labels.js';
import { createSceneBuilder } from '../../src/web/scene.js';
import { createSimulator } from '../../src/web/simulator.js';
import { makeViewport, VIEWPORTS } from '../../src/web/layout/viewport.js';
import type { ThemeFactory } from '../../src/web/themes/theme.js';
import { createRecordingContext } from './fakeCanvas.js';
import { createTestEnv } from './themeSmoke.js';

export interface PlacementCall { reqs: LabelRequest[]; fixed: readonly Rect[]; out: LabelPlacement[] }

const START = 1_700_000_000_000;

const hits = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Visible, non-forced labels of a call that intersect one of its fixed rects (the theme's obstacles), as readable strings. */
export function labelsOnObstacles(c: PlacementCall): string[] {
  const bad: string[] = [];
  c.out.forEach((p, i) => {
    const q = c.reqs[i];
    if (p.hidden || q.priority >= ALWAYS_VISIBLE_PRIORITY) return;
    const box = { x: p.x, y: p.y, w: q.w, h: q.h + (p.showTask ? q.taskH : 0) };
    const o = c.fixed.find((r) => hits(box, r));
    if (o) bad.push(`${q.id} ${JSON.stringify(box)} on ${JSON.stringify(o)}`);
  });
  return bad;
}

/** Drives a theme through sim 24 (start state plus ten simulator steps of 3 s) in the given view. */
export function driveSim24(f: ThemeFactory, view: keyof typeof VIEWPORTS): void {
  const vp = VIEWPORTS[view];
  const theme = f();
  const g = createRecordingContext();
  theme.init(createTestEnv());
  theme.resize(makeViewport(vp.w, vp.h, vp.dpr));
  const sim = createSimulator({ count: 24, seed: 1, start: START });
  const builder = createSceneBuilder();
  let t = 0;
  for (let step = 0; step <= 10; step++) {
    for (let i = 0; i < 3; i++) {
      const now = START + step * 3000 + i * 33;
      const scene = builder.build(sim.snapshot(now), false, now);
      theme.update(scene, 1 / 30);
      theme.render(g, scene, t);
      t += 1 / 30;
    }
  }
  theme.dispose();
}
