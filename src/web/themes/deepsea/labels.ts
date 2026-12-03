// Labels for glowing sea creatures (deep sea, reef): sizing, anchors, easing and drawing.
import { AMBER } from '../../../shared/color.js';
import type { Point, Rect } from '../../layout/geom.js';
import type { LabelPlacement } from '../../layout/labels.js';
import { truncateToWidth } from '../../layout/text.js';
import type { Viewport } from '../../layout/viewport.js';
import { drawOutlinedText } from '../shared/labels.js';

export const SEA_FONT = '-apple-system, system-ui, sans-serif';
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** How a label is coloured: amber for waiting, dim for idle, dim amber for parked. */
export type SeaLabelLook = 'waiting' | 'working' | 'idle' | 'parked';

/** Per-agent label state. `px, py` is the placed box top-left relative to its origin; `lx, ly` eases towards it. */
export interface SeaLabel {
  lx: number; ly: number; labelA: number; taskA: number;
  px: number; py: number; hidden: boolean; showTask: boolean;
  name: string; task: string; w: number;
}

/** A label that has not been placed yet (`px = Infinity`), invisible. */
export function newSeaLabel(): SeaLabel {
  return { lx: 0, ly: 0, labelA: 0, taskA: 0, px: Infinity, py: 0, hidden: false, showTask: false, name: '', task: '', w: 0 };
}

/** Font size from the base bell radius: 0.46 r, at least max(12, 3.6 s) and at most 7 s. */
export function seaFontSize(baseR: number, s: number): number {
  return clamp(baseR * 0.46, Math.max(12, 3.6 * s), 7 * s);
}

/** Height of the name line and of the task line for font size `fs`. */
export function seaLineHeights(fs: number): { lineH: number; taskH: number } {
  return { lineH: fs * 1.3, taskH: fs * 1.15 };
}

/** Where labels may go: the view minus a margin, below the HUD. */
export function seaLabelBounds(v: Viewport): Rect {
  const pad = 10 * v.s;
  const hudBottom = 30 * v.s;
  return { x: pad, y: hudBottom, w: v.w - 2 * pad, h: v.h - hudBottom - pad * 0.4 };
}

/** Truncates `name` and `task` to `maxW` and stores them with the box width in `l`. Sets `g.font`. */
export function measureSeaLabel(g: CanvasRenderingContext2D, l: SeaLabel, name: string, task: string, maxW: number, fs: number): void {
  g.font = `600 ${fs}px ${SEA_FONT}`;
  l.name = truncateToWidth(name, maxW, (t) => g.measureText(t).width);
  const nameW = g.measureText(l.name).width;
  g.font = `${fs * 0.86}px ${SEA_FONT}`;
  l.task = truncateToWidth(task, maxW, (t) => g.measureText(t).width);
  l.w = Math.max(nameW, g.measureText(l.task).width) + fs * 0.4;
}

/** The box over a jelly's bell and upper tentacles at (x, y) with radius r: a `fixed` rect, so labels avoid the jelly. */
export function jellyObstacle(x: number, y: number, r: number): Rect {
  return { x: x - r * 0.75, y: y - r * 0.9, w: r * 1.5, h: r * 2.6 };
}

/**
 * Label anchors around a jelly at (x, y) with radius r for a box `w` wide and `boxH` tall (placeLabels puts the
 * box under the anchor first): `below` the tentacles (`reach` r down), `above` the bell, `beside` it to the right
 * (for jellies resting on the floor).
 */
export function seaLabelAnchors(x: number, y: number, r: number, w: number, boxH: number, reach = 2.45): { below: Point; above: Point; beside: Point } {
  return {
    below: { x, y: y + r * reach },
    above: { x, y: y - r * 0.95 - boxH },
    beside: { x: x + r * 1.75 + w / 2, y: y - boxH / 2 },
  };
}

/** Stores a placement relative to its origin (the jelly's target spot). The first placement is taken at once. */
export function applySeaPlacement(l: SeaLabel, p: LabelPlacement, originX: number, originY: number): void {
  const first = l.px === Infinity;
  l.px = p.x - originX;
  l.py = p.y - originY;
  l.hidden = p.hidden;
  l.showTask = p.showTask;
  if (first) { l.lx = l.px; l.ly = l.py; }
}

/** Eases offset (factor `kr`) and opacity of label and task line (factor `kl`) one step. */
export function easeSeaLabel(l: SeaLabel, kr: number, kl: number): void {
  l.lx += (l.px === Infinity ? 0 : l.px - l.lx) * kr;
  l.ly += (l.px === Infinity ? 0 : l.py - l.ly) * kr;
  l.labelA += ((l.hidden || l.px === Infinity ? 0 : 1) - l.labelA) * kl;
  l.taskA += ((l.showTask ? 1 : 0) - l.taskA) * kl;
}

/**
 * Draws the name (and the task line while it is shown) with its box hanging from (x, y), the jelly's drawn
 * position, kept on screen. `alpha` is the agent's fade.
 */
export function drawSeaLabel(
  g: CanvasRenderingContext2D, l: SeaLabel, x: number, y: number, look: SeaLabelLook, alpha: number, fs: number, v: Viewport,
): void {
  if (l.labelA <= 0.01 || alpha <= 0.01) return;
  const { lineH } = seaLineHeights(fs);
  const cx = clamp(x + l.lx, 2, v.w - l.w - 2) + l.w / 2;
  const top = clamp(y + l.ly, 2, v.h - lineH * 2.2);
  const dim = look === 'idle' ? 0.6 : look === 'parked' ? 0.5 : 1;
  g.globalAlpha = alpha * l.labelA * dim;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(2, fs * 0.22);
  g.strokeStyle = 'rgba(1,6,16,0.75)';
  g.font = `600 ${fs}px ${SEA_FONT}`;
  g.fillStyle = look === 'waiting' ? AMBER : look === 'parked' ? 'hsl(38 55% 66%)' : 'rgba(236,243,255,0.95)';
  drawOutlinedText(g, l.name, cx, top + fs);
  if (l.taskA > 0.01 && l.task) {
    g.globalAlpha = alpha * l.labelA * l.taskA * dim;
    g.font = `${fs * 0.86}px ${SEA_FONT}`;
    g.fillStyle = look === 'waiting' ? 'hsl(38 100% 80%)' : look === 'parked' ? 'hsl(38 40% 70%)' : 'rgba(200,214,240,0.8)';
    drawOutlinedText(g, l.task, cx, top + lineH + fs * 0.95);
  }
}

/**
 * drawSeaLabel while the agent's look cross-fades (`blend` 0..1 from `prevLook` to `look`): both colours, so the
 * label never changes colour in one frame. Settled, or with the same look on both sides, it is one plain draw.
 */
export function drawSeaLabelBlend(
  g: CanvasRenderingContext2D, l: SeaLabel, x: number, y: number, look: SeaLabelLook, prevLook: SeaLabelLook, blend: number,
  alpha: number, fs: number, v: Viewport,
): void {
  if (blend >= 1 || prevLook === look) return drawSeaLabel(g, l, x, y, look, alpha, fs, v);
  drawSeaLabel(g, l, x, y, prevLook, alpha * (1 - blend), fs, v);
  drawSeaLabel(g, l, x, y, look, alpha * blend, fs, v);
}
