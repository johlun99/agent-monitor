import { describe, it, expect } from 'vitest';
import { placeLabels, type LabelRequest, type LabelPlacement } from '../../../src/web/layout/labels.js';
import { VIEWPORTS } from '../../../src/web/layout/viewport.js';
import type { Rect } from '../../../src/web/layout/geom.js';

function mulberry32(seed: number) {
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
function makeReqs(n: number, bounds: Rect, seed: number, spread = 1): LabelRequest[] {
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

function box(p: LabelPlacement, q: LabelRequest): Rect {
  return { x: p.x, y: p.y, w: q.w, h: q.h + (p.showTask ? q.taskH : 0) };
}
function overlap(a: Rect, b: Rect) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
function inside(r: Rect, b: Rect) {
  return r.x >= b.x && r.y >= b.y && r.x + r.w <= b.x + b.w && r.y + r.h <= b.y + b.h;
}

describe('placeLabels (property)', () => {
  for (const [name, vp] of Object.entries(VIEWPORTS)) {
    for (const n of [5, 12, 24, 30, 45]) {
      for (const [seed, spread] of [[1, 1], [2, 1], [3, 0.15], [4, 0.08]]) {
        it(`${name} × ${n} labels, seed ${seed}, spread ${spread}`, () => {
          const bounds = { x: 0, y: 0, w: vp.w, h: vp.h };
          const reqs = makeReqs(n, bounds, seed * 1000 + n, spread);
          const out = placeLabels(reqs, bounds);
          expect(out.map((p) => p.id)).toEqual(reqs.map((q) => q.id));

          const visible = out.map((p, i) => ({ p, q: reqs[i] })).filter(({ p }) => !p.hidden);
          for (const { p, q } of visible) expect(inside(box(p, q), bounds)).toBe(true);
          for (let i = 0; i < visible.length; i++) {
            for (let j = i + 1; j < visible.length; j++) {
              const a = visible[i], b = visible[j];
              if (a.q.priority >= 100 || b.q.priority >= 100) continue;
              expect(overlap(box(a.p, a.q), box(b.p, b.q))).toBe(false);
            }
          }
          for (let i = 0; i < n; i++) {
            if (reqs[i].priority >= 100) expect(out[i]).toMatchObject({ hidden: false, showTask: true });
          }
          expect(placeLabels(reqs, bounds)).toEqual(out);
        });
      }
    }
  }
});

it('dense clusters exercise the fallback paths', () => {
  // across the dense property scenarios, both hiding and dropping the task line must occur
  const all: LabelPlacement[] = [];
  for (const vp of Object.values(VIEWPORTS)) {
    const bounds = { x: 0, y: 0, w: vp.w, h: vp.h };
    for (const n of [5, 12, 24, 30, 45]) {
      for (const [seed, spread] of [[3, 0.15], [4, 0.08]]) all.push(...placeLabels(makeReqs(n, bounds, seed * 1000 + n, spread), bounds));
    }
  }
  expect(all.some((p) => p.hidden)).toBe(true);
  expect(all.some((p) => !p.hidden && !p.showTask)).toBe(true);
});

describe('placeLabels (examples)', () => {
  const bounds = { x: 0, y: 0, w: 1000, h: 800 };
  const req = (id: string, x: number, y: number, priority = 0): LabelRequest =>
    ({ id, anchor: { x, y }, w: 100, h: 20, taskH: 16, priority });

  it('lone label goes under its anchor with task, top-left box', () => {
    const [p] = placeLabels([req('a', 500, 400)], bounds);
    expect(p).toEqual({ id: 'a', x: 450, y: 400, showTask: true, hidden: false });
  });

  it('second label at same anchor moves to another candidate', () => {
    const out = placeLabels([req('a', 500, 400, 10), req('b', 500, 400, 5)], bounds);
    expect(out[0]).toMatchObject({ x: 450, y: 400, hidden: false });
    expect(out[1].hidden).toBe(false);
    expect(overlap(box(out[0], req('a', 500, 400)), box(out[1], req('b', 500, 400)))).toBe(false);
  });

  it('higher priority wins its preferred spot regardless of input order', () => {
    const out = placeLabels([req('lo', 500, 400, 1), req('hi', 500, 400, 50)], bounds);
    expect(out[1]).toMatchObject({ x: 450, y: 400 });
  });

  it('clamps labels near the edge into bounds', () => {
    const [p] = placeLabels([req('a', 5, 795)], bounds);
    expect(inside(box(p, req('a', 5, 795)), bounds)).toBe(true);
  });

  it('drops the task line before hiding, then hides', () => {
    const tiny = { x: 0, y: 0, w: 100, h: 40 };
    const out = placeLabels([req('a', 50, 0, 10), req('b', 50, 0, 5)], tiny);
    expect(out[0]).toMatchObject({ showTask: true, hidden: false });
    expect(out[1]).toMatchObject({ showTask: false, hidden: true });
    const out2 = placeLabels([req('a', 50, 0, 10), req('b', 50, 0, 5)], { x: 0, y: 0, w: 100, h: 56 });
    expect(out2[1]).toMatchObject({ showTask: false, hidden: false });
  });

  it('priority >= 100 is never hidden, even when crowded or larger than bounds', () => {
    const tiny = { x: 0, y: 0, w: 100, h: 40 };
    const out = placeLabels([req('a', 50, 0, 100), req('b', 50, 0, 100), req('c', 50, 0, 150)], tiny);
    for (const p of out) expect(p.hidden).toBe(false);
    const huge = placeLabels([{ id: 'x', anchor: { x: 10, y: 10 }, w: 500, h: 500, taskH: 10, priority: 100 }], tiny);
    expect(huge[0].hidden).toBe(false);
    expect(huge[0]).toMatchObject({ x: 0, y: 0 });
  });

  it('priority 100 in a fully crowded scene keeps its task line and stays visible', () => {
    const tiny = { x: 0, y: 0, w: 100, h: 40 };
    const crowd = [req('a', 50, 0, 200), req('b', 50, 0, 150), req('w', 50, 0, 100)];
    const out = placeLabels(crowd, tiny);
    for (const p of out) expect(p).toMatchObject({ showTask: true, hidden: false });
    // full box (h + taskH) still lies inside bounds
    for (const p of out) expect(inside(box(p, req(p.id, 0, 0)), tiny)).toBe(true);
  });

  it('forced placement picks the least-overlapping full box', () => {
    const b = { x: 0, y: 0, w: 100, h: 60 };
    // 'a' takes the top (0..36); the full 36px box for 'w' fits nowhere free, least overlap is at the bottom (24..60)
    const out = placeLabels([req('a', 50, 0, 200), req('w', 50, 0, 100)], b);
    expect(out[1]).toMatchObject({ x: 0, y: 24, showTask: true, hidden: false });
  });

  it('empty input gives empty output', () => {
    expect(placeLabels([], bounds)).toEqual([]);
  });
});
