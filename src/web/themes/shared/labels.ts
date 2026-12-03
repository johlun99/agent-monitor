// Theme-agnostic label helpers. (No index.ts in this folder: the registry globs `themes/*/index.ts`.)
import type { Point, Rect } from '../../layout/geom.js';
import { placeLabels, type LabelPlacement, type LabelRequest } from '../../layout/labels.js';
import type { SceneAgent } from '../theme.js';

/**
 * The second line of an agent's label, in Swedish: waiting → `waitingFor` (parked: `N h · waitingFor`),
 * working → `Tool · target`, idle → `Klar nyss` / `Klar · N min sedan` / `Klar · N h sedan`.
 */
export function taskText(a: SceneAgent, now: number): string {
  if (a.state === 'waiting') {
    const q = a.waitingFor ?? 'Väntar på dig';
    if (!a.parked || a.waitingSince === undefined) return q;
    return `${Math.floor((now - a.waitingSince) / 3_600_000)} h · ${q}`;
  }
  if (a.state === 'working') {
    if (!a.activity) return 'Jobbar';
    return a.activity.target ? `${a.activity.tool} · ${a.activity.target}` : a.activity.tool;
  }
  const min = Math.floor((now - a.lastActivityAt) / 60_000);
  if (min < 1) return 'Klar nyss';
  return min < 60 ? `Klar · ${min} min sedan` : `Klar · ${Math.floor(min / 60)} h sedan`;
}

/**
 * `placeLabels`, then a second pass for the hidden labels that have an alternative anchor in `alt`: every box
 * placed in the first pass is kept as a fixed obstacle (forced at its own spot) and the hidden ones try their
 * alternative. Output is in input order, like `placeLabels`.
 */
export function placeWithFallback(reqs: LabelRequest[], alt: Map<string, Point>, bounds: Rect): LabelPlacement[] {
  const first = placeLabels(reqs, bounds);
  const retry: LabelRequest[] = [];
  const fixed: LabelRequest[] = [];
  first.forEach((p, i) => {
    const q = reqs[i];
    const anchor = alt.get(p.id);
    if (p.hidden) {
      if (anchor) retry.push({ ...q, anchor });
    } else {
      const h = q.h + (p.showTask ? q.taskH : 0);
      fixed.push({ id: p.id, anchor: { x: p.x + q.w / 2, y: p.y }, w: q.w, h, taskH: 0, priority: 1000 });
    }
  });
  if (retry.length === 0) return first;
  const second = new Map<string, LabelPlacement>();
  for (const p of placeLabels([...fixed, ...retry], bounds).slice(fixed.length)) second.set(p.id, p);
  return first.map((p) => second.get(p.id) ?? p);
}

/** Fills `text` with a dark outline behind it (readable over glow without shadowBlur). Uses the current font/align. */
export function drawOutlinedText(g: CanvasRenderingContext2D, text: string, x: number, y: number): void {
  g.strokeText(text, x, y);
  g.fillText(text, x, y);
}
