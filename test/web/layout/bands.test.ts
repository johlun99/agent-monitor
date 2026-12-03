import { describe, it, expect } from 'vitest';
import { layoutBands } from '../../../src/web/layout/bands.js';
import { VIEWPORTS } from '../../../src/web/layout/viewport.js';

const BANDS: Record<string, [number, number]> = { blocked: [0.08, 0.26], working: [0.31, 0.73], idle: [0.79, 0.92] };
const ids = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`);

describe('layoutBands', () => {
  for (const [name, vp] of Object.entries(VIEWPORTS)) {
    it(`${name}: every point lies within its band`, () => {
      const area = { x: 50, y: 30, w: vp.w - 100, h: vp.h - 60 };
      const groups = { blocked: ids('b', 5), working: ids('w', 17), idle: ids('i', 9) };
      const out = layoutBands(groups, BANDS, area);
      for (const [band, list] of Object.entries(groups)) {
        const [y0, y1] = BANDS[band];
        for (const id of list) {
          const p = out.get(id)!;
          expect(p).toBeDefined();
          expect(p.x).toBeGreaterThanOrEqual(area.x);
          expect(p.x).toBeLessThanOrEqual(area.x + area.w);
          expect(p.y).toBeGreaterThanOrEqual(area.y + y0 * area.h);
          expect(p.y).toBeLessThanOrEqual(area.y + y1 * area.h);
          expect(p.x - p.cellW / 2).toBeGreaterThanOrEqual(area.x - 1e-6);
          expect(p.y + p.cellH / 2).toBeLessThanOrEqual(area.y + y1 * area.h + 1e-6);
        }
      }
    });
  }

  it('24 ids in one band on dell give 24 distinct cells', () => {
    const vp = VIEWPORTS.dell;
    const out = layoutBands({ working: ids('w', 24) }, BANDS, { x: 0, y: 0, w: vp.w, h: vp.h });
    expect(out.size).toBe(24);
    expect(new Set([...out.values()].map((p) => `${p.x},${p.y}`)).size).toBe(24);
  });

  it('groups without a band and empty groups are skipped', () => {
    const out = layoutBands({ working: [], unknown: ['x'] }, BANDS, { x: 0, y: 0, w: 100, h: 100 });
    expect(out.size).toBe(0);
  });
});
