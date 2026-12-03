import { describe, it, expect } from 'vitest';
import { placeLabels, type LabelRequest, type LabelPlacement } from '../../../src/web/layout/labels.js';
import { VIEWPORTS } from '../../../src/web/layout/viewport.js';
import type { Rect } from '../../../src/web/layout/geom.js';
import { baselineScenes, makeReqs, mulberry32 } from './labelScenes.js';
import baseline from './labels.baseline.json';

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

// Seeded rects to keep labels off (bodies, titles), of very different sizes.
function makeFixed(n: number, bounds: Rect, seed: number): Rect[] {
  const r = mulberry32(seed);
  return Array.from({ length: n }, () => {
    const w = 20 + r() * 220, h = 20 + r() * 220;
    return { x: bounds.x + r() * (bounds.w - w), y: bounds.y + r() * (bounds.h - h), w, h };
  });
}

describe('placeLabels › fixed', () => {
  for (const [name, vp] of Object.entries(VIEWPORTS)) {
    for (const n of [5, 12, 24, 45]) {
      for (const [seed, spread] of [[1, 1], [2, 0.3], [3, 0.1]]) {
        it(`never places a visible non-forced label over a fixed rect (${name} × ${n}, seed ${seed})`, () => {
          const bounds = { x: 0, y: 0, w: vp.w, h: vp.h };
          const reqs = makeReqs(n, bounds, seed * 7000 + n, spread);
          // obstacles where the labels are, so they get in the way
          const fixed = makeFixed(Math.ceil(n / 2) + 2, bounds, seed * 9000 + n).map((f, i) => {
            const a = reqs[i % n].anchor;
            return i % 2 ? f : { ...f, x: Math.max(0, Math.min(a.x - f.w / 2, bounds.w - f.w)), y: Math.max(0, Math.min(a.y, bounds.h - f.h)) };
          });
          const out = placeLabels(reqs, bounds, fixed);
          expect(out.map((p) => p.id)).toEqual(reqs.map((q) => q.id));
          out.forEach((p, i) => {
            const q = reqs[i];
            if (p.hidden) return;
            expect(inside(box(p, q), bounds)).toBe(true);
            if (q.priority >= 100) expect(p).toMatchObject({ showTask: true, hidden: false });
            else for (const f of fixed) expect(overlap(box(p, q), f), `${q.id} over ${JSON.stringify(f)}`).toBe(false);
          });
          for (let i = 0; i < n; i++) if (reqs[i].priority >= 100) expect(out[i].hidden).toBe(false);
          expect(placeLabels(reqs, bounds, fixed)).toEqual(out);
        });
      }
    }
  }
});

describe('placeLabels › fixed (examples)', () => {
  const bounds = { x: 0, y: 0, w: 1000, h: 800 };
  const req = (id: string, x: number, y: number, priority = 0): LabelRequest =>
    ({ id, anchor: { x, y }, w: 100, h: 20, taskH: 16, priority });

  it('fixed rects never move and are not returned', () => {
    // a label of the highest priority, right where the fixed rect is: the label moves, the rect does not
    const fixed: Rect[] = [{ x: 450, y: 400, w: 100, h: 36 }];
    const copy = structuredClone(fixed);
    const out = placeLabels([req('a', 500, 400, 5000), req('b', 500, 400, 10)], bounds, fixed);
    expect(out.map((p) => p.id)).toEqual(['a', 'b']);
    expect(fixed).toEqual(copy);
    for (const [i, p] of out.entries()) expect(overlap(box(p, req(p.id, 0, 0)), fixed[0]), `label ${i}`).toBe(false);
    expect(out[0]).not.toMatchObject({ x: 450, y: 400 });
  });

  it('forced labels avoid fixed rects when a free candidate exists', () => {
    const fixed: Rect[] = [{ x: 400, y: 390, w: 200, h: 60 }];
    const [p] = placeLabels([req('w', 500, 400, 100)], bounds, fixed);
    expect(p).toMatchObject({ showTask: true, hidden: false });
    expect(overlap(box(p, req('w', 0, 0)), fixed[0])).toBe(false);
  });

  it('forced labels with no free candidate take the least overlap, counting fixed rects', () => {
    // like 'forced placement picks the least-overlapping full box', with the blocker fixed instead of placed
    const b = { x: 0, y: 0, w: 100, h: 60 };
    const out = placeLabels([req('w', 50, 0, 100)], b, [{ x: 0, y: 0, w: 100, h: 36 }]);
    expect(out[0]).toMatchObject({ x: 0, y: 24, showTask: true, hidden: false });
  });

  it('non-forced labels drop their task line, then hide, rather than cover a fixed rect', () => {
    const b = { x: 0, y: 0, w: 100, h: 56 };
    expect(placeLabels([req('a', 50, 0, 10)], b, [{ x: 0, y: 0, w: 100, h: 36 }])[0]).toMatchObject({ y: 36, showTask: false, hidden: false });
    expect(placeLabels([req('a', 50, 0, 10)], b, [{ x: 0, y: 0, w: 100, h: 40 }])[0]).toMatchObject({ hidden: true });
  });
});

describe('placeLabels › without fixed the result is unchanged', () => {
  const recorded = baseline as Record<string, LabelPlacement[]>;
  for (const s of baselineScenes()) {
    it(s.name, () => {
      expect(placeLabels(s.reqs, s.bounds)).toEqual(recorded[s.name]);
      expect(placeLabels(s.reqs, s.bounds, [])).toEqual(recorded[s.name]);
    });
  }
});
