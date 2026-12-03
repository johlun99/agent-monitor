import type { Point, Rect } from './geom.js';

export interface LabelRequest { id: string; anchor: Point; w: number; h: number; taskH: number; priority: number }

/**
 * `x, y` is the TOP-LEFT corner of the label box. The box is `w` wide and `h + (showTask ? taskH : 0)` tall
 * (name line on top, task line below it). Visible boxes lie inside `bounds`, except a box larger than
 * `bounds` (it is pinned to the bounds' top/left edge). Hidden labels still get a position (their
 * preferred spot) but must not be drawn.
 */
export interface LabelPlacement { id: string; x: number; y: number; showTask: boolean; hidden: boolean }

/** Labels with at least this priority (waiting) are never hidden. */
export const ALWAYS_VISIBLE_PRIORITY = 100;

const NUDGES = 6;

/**
 * Candidate top-left corners in preference order: under, over, right, left of the anchor, then vertical
 * nudges ±k·h/2 (k = 1..6) of each of those four. Every candidate is clamped into `bounds`.
 */
function candidates(q: LabelRequest, boxH: number, bounds: Rect): Point[] {
  const { x: ax, y: ay } = q.anchor;
  const base: Point[] = [
    { x: ax - q.w / 2, y: ay },
    { x: ax - q.w / 2, y: ay - boxH },
    { x: ax, y: ay - boxH / 2 },
    { x: ax - q.w, y: ay - boxH / 2 },
  ];
  const out = [...base];
  for (let k = 1; k <= NUDGES; k++) {
    for (const b of base) {
      out.push({ x: b.x, y: b.y + (k * q.h) / 2 }, { x: b.x, y: b.y - (k * q.h) / 2 });
    }
  }
  return out.map((p) => ({
    x: Math.max(bounds.x, Math.min(p.x, bounds.x + bounds.w - q.w)),
    y: Math.max(bounds.y, Math.min(p.y, bounds.y + bounds.h - boxH)),
  }));
}

function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Greedy placement in descending priority (ties keep input order). Each label takes the first candidate
 * that overlaps no already placed box; failing that, the same candidates without the task line; failing
 * that it is hidden. Labels with priority >= 100 (waiting: the task line carries `waitingFor`) ALWAYS keep
 * their task line and are never hidden: they only try the full box (h + taskH), and if no candidate is free
 * they take the candidate whose full box has the least total overlap. Output is in input order. Pure and
 * deterministic.
 *
 * `fixed` boxes (top-left `x, y`, `w`, `h`: drawn bodies, titles) count as placed before any label: no visible
 * label with priority < 100 overlaps them, forced labels avoid them when they can and count them in the overlap
 * when they cannot. They never move and are not returned. Without `fixed` the result is the same as with `[]`.
 */
export function placeLabels(reqs: LabelRequest[], bounds: Rect, fixed: readonly Rect[] = []): LabelPlacement[] {
  const order = reqs.map((_, i) => i).sort((a, b) => reqs[b].priority - reqs[a].priority || a - b);
  const placed: Rect[] = [...fixed];
  const result: LabelPlacement[] = new Array(reqs.length);

  for (const i of order) {
    const q = reqs[i];
    const forced = q.priority >= ALWAYS_VISIBLE_PRIORITY;
    let done = false;
    for (const showTask of forced ? [true] : [true, false]) {
      const boxH = q.h + (showTask ? q.taskH : 0);
      for (const c of candidates(q, boxH, bounds)) {
        const box = { x: c.x, y: c.y, w: q.w, h: boxH };
        if (placed.every((p) => overlapArea(p, box) === 0)) {
          placed.push(box);
          result[i] = { id: q.id, x: c.x, y: c.y, showTask, hidden: false };
          done = true;
          break;
        }
      }
      if (done) break;
    }
    if (done) continue;

    if (forced) {
      const boxH = q.h + q.taskH;
      const cands = candidates(q, boxH, bounds);
      let best = cands[0];
      let bestOverlap = Infinity;
      for (const c of cands) {
        const box = { x: c.x, y: c.y, w: q.w, h: boxH };
        const o = placed.reduce((s, p) => s + overlapArea(p, box), 0);
        if (o < bestOverlap) {
          bestOverlap = o;
          best = c;
        }
      }
      placed.push({ x: best.x, y: best.y, w: q.w, h: boxH });
      result[i] = { id: q.id, x: best.x, y: best.y, showTask: true, hidden: false };
    } else {
      const [c] = candidates(q, q.h, bounds);
      result[i] = { id: q.id, x: c.x, y: c.y, showTask: false, hidden: true };
    }
  }
  return result;
}
