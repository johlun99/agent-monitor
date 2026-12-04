// Where node labels go: outwards from the hub, clear of node markers, branches and the hub.
import type { Point, Rect } from '../../layout/geom.js';
import type { LabelRequest } from '../../layout/labels.js';
import type { Viewport } from '../../layout/viewport.js';
import { placeWithFallback, taskText } from '../shared/labels.js';
import type { Scene } from '../theme.js';
import { applyPlacement, formatRate, labelAnchor, labelRequest, measureNodeLabel, obstacle, type LabelMetrics, type NodeLabel } from './labels.js';
import { BRANCH_R, labelMaxWidth, type Ring } from './network.js';
import { lookOf, showsRate, type NodeLook } from './style.js';

/** Waiting labels are never hidden and keep their question; parked ones are not on the network. */
const PRIORITY: Record<NodeLook, number> = { waiting: 100, working: 50, idle: 30, parked: 10 };

/**
 * Measures and places the label of every node with a slot. Each label prefers the side away from the hub (past
 * the node's sub-agent branches) and falls back to the side towards the hub; markers, branches and the hub are
 * fixed obstacles. Placements are stored relative to the slot. Sets `g.font`.
 */
export function placeNodeLabels(
  g: CanvasRenderingContext2D, scene: Scene, slots: Map<string, Point>, labels: Map<string, NodeLabel>,
  ring: Ring, m: LabelMetrics, nodeR: number, view: Viewport, net: Rect, pad: number,
): void {
  const maxW = labelMaxWidth(view, slots.size, m.fs);
  const c = ring.center;
  const reqs: LabelRequest[] = [];
  const fixed: Rect[] = [obstacle(c.x, c.y, ring.hubR * 3, ring.hubR * 3)];
  const alt = new Map<string, Point>();
  for (const a of scene.agents) {
    const p = slots.get(a.id);
    const l = labels.get(a.id);
    if (!p || !l) continue;
    const look = lookOf(a);
    const d = Math.hypot(p.x - c.x, p.y - c.y) || 1;
    const ux = (p.x - c.x) / d;
    const uy = (p.y - c.y) / d;
    const subs = Math.min(4, a.subagents.length);
    fixed.push(obstacle(p.x, p.y, nodeR * 3, nodeR * 3));
    if (subs) {
      const L = nodeR * BRANCH_R;
      fixed.push(obstacle(p.x + ux * L * 0.6, p.y + uy * L * 0.6, L * 1.3, L * 1.3));
    }
    const task = look === 'working' ? `> ${taskText(a, scene.now)}` : taskText(a, scene.now);
    measureNodeLabel(g, l, a.name, task, look === 'waiting', maxW, m, showsRate(a) ? formatRate(a.tokensPerMin!) : '');
    const clear = nodeR * 1.6 + (subs ? nodeR * BRANCH_R : 0);
    reqs.push(labelRequest(a.id, l, m, labelAnchor(l, m, p.x, p.y, ux, uy, clear), PRIORITY[look]));
    alt.set(a.id, labelAnchor(l, m, p.x, p.y, -ux, -uy, nodeR * 1.6));
  }
  const bounds = { x: net.x + pad * 0.5, y: net.y + pad * 0.3, w: net.w - pad, h: net.h - pad * 0.6 };
  for (const pl of placeWithFallback(reqs, alt, bounds, fixed)) {
    const p = slots.get(pl.id);
    const l = labels.get(pl.id);
    if (p && l) applyPlacement(l, pl, p.x, p.y);
  }
}
