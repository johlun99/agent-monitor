import { describe, it, expect } from 'vitest';
import { ringPositions } from '../../../src/web/layout/ring.js';

const C = { x: 400, y: 300 };
const norm = (p: { x: number; y: number }, rx: number, ry: number) => Math.hypot((p.x - C.x) / rx, (p.y - C.y) / ry);

describe('ringPositions', () => {
  it('n points lie on the ellipse within 0.5 px', () => {
    const rx = 300, ry = 180;
    for (let n = 1; n <= 10; n++) {
      const pts = ringPositions(n, C, rx, ry);
      expect(pts).toHaveLength(n);
      for (const p of pts) {
        // distance to ellipse along the ray from center, in px
        const k = norm(p, rx, ry);
        const d = Math.hypot(p.x - C.x, p.y - C.y);
        expect(Math.abs(d - d / k)).toBeLessThanOrEqual(0.5);
      }
    }
  });

  it('12 with twoRingsAbove 10 gives exactly two radii', () => {
    const pts = ringPositions(12, C, 300, 180, { twoRingsAbove: 10 });
    expect(pts).toHaveLength(12);
    const radii = new Set(pts.map((p) => norm(p, 300, 180).toFixed(6)));
    expect([...radii].sort()).toEqual(['0.600000', '1.000000']);
  });

  it('defaults to two rings above 10, one ring at 10', () => {
    expect(new Set(ringPositions(10, C, 100, 100).map((p) => norm(p, 100, 100).toFixed(6))).size).toBe(1);
    expect(new Set(ringPositions(11, C, 100, 100).map((p) => norm(p, 100, 100).toFixed(6))).size).toBe(2);
  });

  it('start angle places the first point', () => {
    const [p] = ringPositions(4, C, 100, 50, { start: 0 });
    expect(p.x).toBeCloseTo(500);
    expect(p.y).toBeCloseTo(300);
    const [q] = ringPositions(4, C, 100, 50);
    expect(q.x).toBeCloseTo(400);
    expect(q.y).toBeCloseTo(250); // default start is the top
  });

  it('0 gives empty list', () => {
    expect(ringPositions(0, C, 10, 10)).toEqual([]);
  });
});
