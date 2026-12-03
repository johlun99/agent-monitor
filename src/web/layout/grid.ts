import type { Rect } from './geom.js';

/** Columns for `count` items in a `w`×`h` area: clamp(round(sqrt(count·w/h)), 1, count). */
export function gridCols(count: number, w: number, h: number): number {
  const ratio = w / h;
  const raw = Math.round(Math.sqrt(count * (Number.isFinite(ratio) ? ratio : w > 0 ? count : 1)));
  return Math.max(1, Math.min(count, raw));
}

/**
 * Splits `area` into `count` cells, row by row. Rows have equal height, and the last row shares the full
 * width between its (possibly fewer) cells. Returns cells in reading order.
 */
export function gridCells(count: number, area: Rect): Rect[] {
  if (count <= 0) return [];
  const cols = gridCols(count, area.w, area.h);
  const rows = Math.ceil(count / cols);
  const ch = area.h / rows;
  const cells: Rect[] = [];
  for (let i = 0; i < count; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const inRow = r === rows - 1 ? count - r * cols : cols;
    const cw = area.w / inRow;
    cells.push({ x: area.x + c * cw, y: area.y + r * ch, w: cw, h: ch });
  }
  return cells;
}
