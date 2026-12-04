// Node labels: a small terminal box per node with the name, `AWAITING INPUT` for waiting nodes, and the task line.
import type { Point, Rect } from '../../layout/geom.js';
import type { LabelPlacement, LabelRequest } from '../../layout/labels.js';
import { truncateToWidth } from '../../layout/text.js';
import { clamp, MONO, nodeColor, phosphor, phosphorDim, type NodeLook } from './style.js';

export const AWAITING = 'AWAITING INPUT';

/** A token rate for a label: `800/min` below 1000, else one decimal and k, like `5.1k/min`. */
export function formatRate(tpm: number): string {
  const r = Math.round(tpm);
  return r < 1000 ? `${r}/min` : `${(tpm / 1000).toFixed(1)}k/min`;
}

/**
 * The blink of `AWAITING INPUT` (0.5..1): on for most of a 1.8 s cycle, then a short soft dip, like an old amber
 * monitor's cursor rather than a flashing alarm.
 */
export function awaitingBlink(t: number): number {
  const u = (t / 1.8) % 1;
  const off = u < 0.62 ? 0 : u < 0.7 ? (u - 0.62) / 0.08 : u < 0.9 ? 1 : 1 - (u - 0.9) / 0.1;
  return 1 - 0.5 * off;
}

/** Per-node label state. `px, py` is the placed box top-left relative to the node's slot; `lx, ly` eases to it. */
export interface NodeLabel {
  lx: number; ly: number; px: number; py: number; labelA: number; taskA: number;
  hidden: boolean; showTask: boolean;
  name: string; task: string;
  /** The token rate shown right-aligned on the name row (`''` for none), set by the placement pass. */
  rate: string;
  /** Request box (with margin) width and name-block height for the current look. */
  w: number; headH: number;
  waiting: boolean;
}

export function newNodeLabel(): NodeLabel {
  return { lx: 0, ly: 0, px: Infinity, py: 0, labelA: 0, taskA: 0, hidden: false, showTask: false, name: '', task: '', rate: '', w: 0, headH: 0, waiting: false };
}

export interface LabelMetrics { fs: number; lineH: number; taskH: number; padX: number; padY: number; gap: number }

export function labelMetrics(fs: number): LabelMetrics {
  return { fs, lineH: fs * 1.3, taskH: fs * 1.2, padX: fs * 0.55, padY: fs * 0.3, gap: fs * 0.3 };
}

const nameFont = (fs: number) => `600 ${fs}px ${MONO}`;
const taskFont = (fs: number) => `${fs * 0.86}px ${MONO}`;

/** Space between the name and the rate on the name row. */
const rateGap = (m: LabelMetrics) => m.fs * 1.2;

/**
 * Truncates the texts to `maxW` and sizes the box. A `rate` goes right-aligned on the name row: the name gives way
 * for it (down to half of `maxW`) and its width is part of the box. Sets `g.font`.
 */
export function measureNodeLabel(
  g: CanvasRenderingContext2D, l: NodeLabel, name: string, task: string, waiting: boolean, maxW: number, m: LabelMetrics,
  rate = '',
): void {
  const measure = (t: string) => g.measureText(t).width;
  g.font = taskFont(m.fs);
  const extra = rate ? measure(rate) + rateGap(m) : 0;
  l.rate = rate;
  g.font = nameFont(m.fs);
  l.name = truncateToWidth(name, rate ? Math.max(maxW * 0.5, maxW - extra) : maxW, measure);
  let w = measure(l.name) + extra;
  g.font = taskFont(m.fs);
  l.task = truncateToWidth(task, maxW, measure);
  w = Math.max(w, measure(l.task));
  if (waiting) w = Math.max(w, measure(`${AWAITING} █`));
  l.waiting = waiting;
  l.w = w + 2 * m.padX + 2 * m.gap;
  l.headH = 2 * m.padY + m.lineH * (waiting ? 2 : 1) + 2 * m.gap;
}

/**
 * The request for a node at (x, y) whose label should sit on the side `dir` (unit vector, away from the node),
 * clear of `clear` px around the node. placeLabels tries "under the anchor" first, so the anchor is the top
 * centre of the box in that spot.
 */
export function labelAnchor(l: NodeLabel, m: LabelMetrics, x: number, y: number, dx: number, dy: number, clear: number): Point {
  const boxH = l.headH + m.taskH;
  const reach = clear + Math.abs(dx) * l.w / 2 + Math.abs(dy) * boxH / 2;
  return { x: x + dx * reach, y: y + dy * reach - boxH / 2 };
}

export function labelRequest(id: string, l: NodeLabel, m: LabelMetrics, anchor: Point, priority: number): LabelRequest {
  return { id, anchor, w: l.w, h: l.headH, taskH: m.taskH, priority };
}

/** A `fixed` rect (box centred on (x, y)) so labels keep clear of node markers, branches and the hub. */
export function obstacle(x: number, y: number, w: number, h: number): Rect {
  return { x: x - w / 2, y: y - h / 2, w, h };
}

/** Stores a placement relative to the node's slot. The first placement is taken at once. */
export function applyPlacement(l: NodeLabel, p: LabelPlacement, slotX: number, slotY: number): void {
  const first = l.px === Infinity;
  l.px = p.x - slotX;
  l.py = p.y - slotY;
  l.hidden = p.hidden;
  l.showTask = p.showTask;
  if (first) { l.lx = l.px; l.ly = l.py; }
}

export function easeLabel(l: NodeLabel, kr: number, kl: number): void {
  if (l.px !== Infinity) {
    l.lx += (l.px - l.lx) * kr;
    l.ly += (l.py - l.ly) * kr;
  }
  l.labelA += ((l.hidden || l.px === Infinity ? 0 : 1) - l.labelA) * kl;
  l.taskA += ((l.showTask ? 1 : 0) - l.taskA) * kl;
}

export interface LabelStyle {
  look: NodeLook; hue: number; alpha: number; t: number;
  /** 0..1, bright right after a state change. */
  flash: number;
  /** Node position, for the leader line. */
  nx: number; ny: number; nodeR: number;
  viewW: number; viewH: number;
}

/** Top-left of the drawn box (inside the request margin), kept on screen. Writes into `out`. */
export function labelBox(l: NodeLabel, m: LabelMetrics, x: number, y: number, viewW: number, viewH: number, out: { x: number; y: number; w: number; h: number }): void {
  out.w = l.w - 2 * m.gap;
  out.h = l.headH - 2 * m.gap + (l.taskA > 0.01 && l.task ? m.taskH * l.taskA : 0);
  out.x = clamp(x + l.lx + m.gap, 2, viewW - out.w - 2);
  out.y = clamp(y + l.ly + m.gap, 2, viewH - out.h - 2);
}

const box = { x: 0, y: 0, w: 0, h: 0 };

/** The thin line from a node to its label box when the box sits away from the node. Draw all before any box. */
export function drawLeader(g: CanvasRenderingContext2D, l: NodeLabel, m: LabelMetrics, x: number, y: number, o: LabelStyle): void {
  const a = o.alpha * l.labelA;
  if (a <= 0.01) return;
  labelBox(l, m, x, y, o.viewW, o.viewH, box);
  const cx = clamp(o.nx, box.x, box.x + box.w);
  const cy = clamp(o.ny, box.y, box.y + box.h);
  const dist = Math.hypot(cx - o.nx, cy - o.ny);
  if (!(dist > o.nodeR * 2.2)) return;
  g.globalAlpha = a * (o.look === 'idle' ? 0.25 : 0.45);
  g.strokeStyle = nodeColor(o.look, o.hue, 1);
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(o.nx + ((cx - o.nx) / dist) * o.nodeR * 1.5, o.ny + ((cy - o.ny) / dist) * o.nodeR * 1.5);
  g.lineTo(cx, cy);
  g.stroke();
  g.globalAlpha = 1;
}

/**
 * Draws the label of a node whose slot is drawn at (x, y). Waiting: amber name, a blinking `AWAITING INPUT █`
 * and the question, with a warm halo; working: bright name in the project colour and `> task`; idle: dim.
 */
export function drawNodeLabel(g: CanvasRenderingContext2D, l: NodeLabel, m: LabelMetrics, x: number, y: number, o: LabelStyle): void {
  const a = o.alpha * l.labelA;
  if (a <= 0.01) return;
  labelBox(l, m, x, y, o.viewW, o.viewH, box);
  const waiting = o.look === 'waiting';
  const idle = o.look === 'idle';
  const blink = waiting ? awaitingBlink(o.t) : 1;

  g.globalAlpha = a;
  if (waiting) {
    // the warm halo of an old amber monitor
    g.shadowColor = 'hsla(38 100% 55% / 0.55)';
    g.shadowBlur = m.fs * 1.1;
  }
  g.fillStyle = waiting ? 'rgba(18,10,0,0.86)' : 'rgba(0,12,6,0.84)';
  g.fillRect(box.x, box.y, box.w, box.h);
  if (waiting) {
    g.shadowBlur = 0;
    g.shadowColor = 'rgba(0,0,0,0)';
  }
  g.lineWidth = Math.max(1, m.fs * 0.08);
  g.strokeStyle = nodeColor(o.look, o.hue, waiting ? 0.5 + 0.45 * blink : idle ? 0.3 + 0.4 * o.flash : 0.55 + 0.4 * o.flash);
  g.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);

  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  const tx = box.x + m.padX;
  let by = box.y + m.padY + m.fs * 0.98;
  g.font = nameFont(m.fs);
  g.fillStyle = nodeColor(o.look, o.hue, idle ? 0.7 + 0.3 * o.flash : 1, waiting ? 4 : 10 + 12 * o.flash);
  g.fillText(l.name, tx, by);
  if (l.rate && o.look === 'working') {
    // the token rate, right-aligned on the name row in a lower alpha (the node colour, never amber)
    g.font = taskFont(m.fs);
    g.textAlign = 'right';
    g.globalAlpha = a * 0.62;
    g.fillStyle = nodeColor('working', o.hue, 1, 6);
    g.fillText(l.rate, box.x + box.w - m.padX, by);
    g.textAlign = 'left';
    g.globalAlpha = a;
  }
  if (l.waiting) {
    by += m.lineH;
    g.font = taskFont(m.fs);
    g.globalAlpha = a * blink;
    g.fillStyle = nodeColor('waiting', o.hue, 1, 6);
    g.fillText(AWAITING, tx, by);
    if (blink > 0.8) {
      const cw = g.measureText(AWAITING).width + m.fs * 0.45;
      g.fillRect(tx + cw, by - m.fs * 0.72, m.fs * 0.5, m.fs * 0.82);
    }
    g.globalAlpha = a;
  }
  if (l.taskA > 0.01 && l.task) {
    by += m.taskH;
    g.globalAlpha = a * l.taskA;
    g.font = taskFont(m.fs);
    g.fillStyle = waiting ? 'hsla(38 100% 80% / 0.92)' : idle ? phosphorDim(0.6) : phosphor(0.75);
    g.fillText(l.task, tx, by);
  }
  g.globalAlpha = 1;
}
