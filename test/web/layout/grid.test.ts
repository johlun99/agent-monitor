import { describe, it, expect } from 'vitest';
import { gridCells } from '../../../src/web/layout/grid.js';
import { VIEWPORTS } from '../../../src/web/layout/viewport.js';
import type { Rect } from '../../../src/web/layout/geom.js';

const EPS = 1e-6;
function inside(r: Rect, a: Rect) {
  return r.x >= a.x - EPS && r.y >= a.y - EPS && r.x + r.w <= a.x + a.w + EPS && r.y + r.h <= a.y + a.h + EPS;
}
function overlap(a: Rect, b: Rect) {
  return a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;
}

describe('gridCells', () => {
  for (const [name, vp] of Object.entries(VIEWPORTS)) {
    it(`${name}: 1-8 cells inside area, no overlap, right count`, () => {
      const area = { x: 10, y: 20, w: vp.w - 20, h: vp.h - 40 };
      for (let n = 1; n <= 8; n++) {
        const cells = gridCells(n, area);
        expect(cells).toHaveLength(n);
        for (const c of cells) {
          expect(inside(c, area)).toBe(true);
          expect(c.w).toBeGreaterThan(0);
          expect(c.h).toBeGreaterThan(0);
        }
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) expect(overlap(cells[i], cells[j])).toBe(false);
      }
    });
  }

  it('portrait with 3 cells gives 1 column', () => {
    const cells = gridCells(3, { x: 0, y: 0, w: VIEWPORTS.dell.w, h: VIEWPORTS.dell.h });
    expect(new Set(cells.map((c) => c.x)).size).toBe(1);
    expect(new Set(cells.map((c) => c.y)).size).toBe(3);
  });

  it('landscape with 3 cells gives 2 columns, last row shares the width', () => {
    const area = { x: 0, y: 0, w: VIEWPORTS.studio.w, h: VIEWPORTS.studio.h };
    const cells = gridCells(3, area);
    expect(cells.slice(0, 2).map((c) => c.w)).toEqual([area.w / 2, area.w / 2]);
    expect(cells[2]).toEqual({ x: 0, y: area.h / 2, w: area.w, h: area.h / 2 });
  });

  it('0 cells gives empty list', () => {
    expect(gridCells(0, { x: 0, y: 0, w: 100, h: 100 })).toEqual([]);
  });

  it('degenerate areas stay finite', () => {
    for (const area of [{ x: 0, y: 0, w: 0, h: 0 }, { x: 0, y: 0, w: 500, h: 0 }, { x: 0, y: 0, w: 0, h: 500 }]) {
      for (const c of gridCells(4, area)) for (const v of [c.x, c.y, c.w, c.h]) expect(Number.isFinite(v)).toBe(true);
    }
  });
});
