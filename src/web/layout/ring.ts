import type { Point } from './geom.js';

/**
 * `count` points evenly spaced by angle on the ellipse (center, rx, ry), starting at angle `start`
 * (radians, default -π/2 = top) and going clockwise in screen coordinates. When `count > twoRingsAbove`
 * (default 10) points alternate between radius factor 1 (even index) and 0.6 (odd index).
 */
export function ringPositions(
  count: number,
  center: Point,
  rx: number,
  ry: number,
  o: { start?: number; twoRingsAbove?: number } = {},
): Point[] {
  const start = o.start ?? -Math.PI / 2;
  const twoRings = count > (o.twoRingsAbove ?? 10);
  const pts: Point[] = [];
  for (let i = 0; i < count; i++) {
    const a = start + (2 * Math.PI * i) / count;
    const f = twoRings && i % 2 === 1 ? 0.6 : 1;
    pts.push({ x: center.x + rx * f * Math.cos(a), y: center.y + ry * f * Math.sin(a) });
  }
  return pts;
}
