import type { Rect } from './geom.js';
import { gridCells } from './grid.js';

export interface BandCell { x: number; y: number; cellW: number; cellH: number }

/**
 * Lays out each group as a grid inside its band. `bands[name] = [y0, y1]` are fractions of `area.h`
 * (the band spans the full `area.w`). In the result, `x, y` is the CENTER of the id's cell and
 * `cellW`/`cellH` its size. Groups without a band entry are skipped.
 */
export function layoutBands(
  groups: Record<string, string[]>,
  bands: Record<string, [number, number]>,
  area: Rect,
): Map<string, BandCell> {
  const out = new Map<string, BandCell>();
  for (const [name, ids] of Object.entries(groups)) {
    const band = bands[name];
    if (!band || ids.length === 0) continue;
    const [y0, y1] = band;
    const rect = { x: area.x, y: area.y + y0 * area.h, w: area.w, h: (y1 - y0) * area.h };
    const cells = gridCells(ids.length, rect);
    ids.forEach((id, i) => {
      const c = cells[i];
      out.set(id, { x: c.x + c.w / 2, y: c.y + c.h / 2, cellW: c.w, cellH: c.h });
    });
  }
  return out;
}
