// The network: layout of the view (network, log, HUD), ring slots per agent, and drawing of hub, links, packets,
// node markers and sub-agent branches.
import type { Point, Rect } from '../../layout/geom.js';
import { ringPositions } from '../../layout/ring.js';
import type { Viewport } from '../../layout/viewport.js';
import type { Scene, SceneAgent } from '../theme.js';
import { clamp, MONO, nodeColor, phosphor, type NodeLook } from './style.js';

const TAU = Math.PI * 2;
const NO_DASH: number[] = [];

/** Network share of the width (landscape) or height (portrait). */
export const NET_SHARE = { landscape: 0.6, portrait: 0.58 };

export interface TerminalAreas {
  hudH: number; pad: number; net: Rect; log: Rect;
  /** The usage panel, under the log in its column; absent when the panel is hidden (usageShare 0). */
  usage?: Rect;
}

/** The usage panel's share of the log column when fully shown. */
export const USAGE_SHARE = 0.6;

/** HUD font size. */
export const hudFontSize = (v: Viewport) => clamp(5 * v.s, 13, 22);

/**
 * The HUD band on top, then the network (left 60 % in landscape, top 58 % in portrait) and the log column
 * (right 40 % / bottom 42 %), with a margin around it. `usageShare` (0..1, eased by the theme) splits the column:
 * the log keeps the top `1 - 0.6 * usageShare` and the usage panel takes the rest below it. At 0 the log has the
 * whole column and there is no usage rect, exactly as before the panel existed.
 */
export function terminalAreas(v: Viewport, usageShare = 0): TerminalAreas {
  const hudH = hudFontSize(v) * 2.6;
  const pad = 8 * v.s;
  let net: Rect;
  let col: Rect;
  if (v.orientation === 'portrait') {
    const split = v.h * NET_SHARE.portrait;
    net = { x: 0, y: hudH, w: v.w, h: split - hudH };
    col = { x: pad, y: split + pad * 0.5, w: v.w - 2 * pad, h: v.h - split - pad * 1.5 };
  } else {
    const split = v.w * NET_SHARE.landscape;
    net = { x: 0, y: hudH, w: split, h: v.h - hudH };
    col = { x: split + pad * 0.5, y: hudH, w: v.w - split - pad * 1.5, h: v.h - hudH - pad };
  }
  const share = clamp(usageShare, 0, 1);
  if (!(share > 0)) return { hudH, pad, net, log: col };
  const gap = pad * 0.6 * share;
  const split = col.y + col.h * (1 - USAGE_SHARE * share);
  return {
    hudH, pad, net,
    log: { x: col.x, y: col.y, w: col.w, h: split - gap / 2 - col.y },
    usage: { x: col.x, y: split + gap / 2, w: col.w, h: col.y + col.h - split - gap / 2 },
  };
}

/** Agents on the network: live and not parked (parked ones are listed in the log panel instead). */
export const onNetwork = (a: SceneAgent) => a.leavingSince === undefined && !(a.state === 'waiting' && a.parked);

export interface Ring { center: Point; rx: number; ry: number; hubR: number }

/** Node label font size for `n` nodes on the network, shrinking smoothly as it fills up. */
export function nodeFontSize(v: Viewport, n: number): number {
  const { net } = terminalAreas(v);
  return clamp(Math.min(net.w, net.h) / (26 + n * 1.4), Math.max(11, 2.8 * v.s), 6 * v.s);
}

/** Node marker half-size for font size fs. */
export const nodeRadius = (fs: number, v: Viewport) => clamp(fs * 0.36, 3.5, 2.6 * v.s);

/** Widest a node label's text may get (it is cut with '…' beyond this). */
export function labelMaxWidth(v: Viewport, n: number, fs: number): number {
  const { net } = terminalAreas(v);
  return clamp(net.w * (n <= 12 ? 0.3 : n <= 24 ? 0.22 : 0.17), fs * 8, fs * 24);
}

/**
 * The hub at the centre of the network and the outer ring's radii for `n` nodes (the inner ring is 0.6 of it).
 * The ring leaves room outside it for a typical label (labels sit outwards), so side labels stay by their node.
 */
export function ringGeometry(v: Viewport, n: number): Ring {
  const { net, pad } = terminalAreas(v);
  const m = Math.min(net.w, net.h);
  const fs = nodeFontSize(v, n);
  const labelW = Math.min(labelMaxWidth(v, n, fs) + fs * 1.7, fs * 13);
  return {
    center: { x: net.x + net.w / 2, y: net.y + net.h / 2 },
    rx: Math.max(m * 0.2, net.w / 2 - labelW - nodeRadius(fs, v) * 2 - pad),
    ry: Math.max(m * 0.2, net.h / 2 - fs * 4.4 - pad),
    hubR: clamp(m * 0.05, 14, 24 * v.s),
  };
}

/**
 * A ring slot per agent on the network, ordered by project (first appearance) and then by first appearance, so
 * a project's nodes sit together and the order is stable. More than 10 nodes alternate between an outer and an
 * inner ring. A state change never moves a node; only agents joining, leaving or (un)parking do.
 */
export function networkSlots(scene: Scene, v: Viewport): Map<string, Point> {
  const projectIndex = new Map<string, number>();
  scene.projects.forEach((p, i) => projectIndex.set(p.name, i));
  const list = scene.agents
    .map((a, i) => ({ a, i, p: projectIndex.get(a.project) ?? 0 }))
    .filter((e) => onNetwork(e.a))
    .sort((x, y) => x.p - y.p || x.i - y.i);
  const r = ringGeometry(v, list.length);
  const pts = ringPositions(list.length, r.center, r.rx, r.ry, { twoRingsAbove: 10 });
  const out = new Map<string, Point>();
  list.forEach((e, i) => out.set(e.a.id, pts[i]));
  return out;
}

/** The hub: a glowing hexagon with `localhost`, inside a slowly turning dashed ring. */
export function drawHub(g: CanvasRenderingContext2D, c: Point, r: number, t: number, dash: number[], fs: number): void {
  g.save();
  g.translate(c.x, c.y);
  g.globalCompositeOperation = 'lighter';
  const glow = g.createRadialGradient(0, 0, 0, 0, 0, r * 3);
  glow.addColorStop(0, phosphor(0.22));
  glow.addColorStop(1, phosphor(0));
  g.fillStyle = glow;
  g.beginPath();
  g.arc(0, 0, r * 3, 0, TAU);
  g.fill();
  g.globalCompositeOperation = 'source-over';
  g.beginPath();
  for (let k = 0; k <= 6; k++) {
    const q = (k * Math.PI) / 3 + Math.PI / 6;
    if (k === 0) g.moveTo(Math.cos(q) * r, Math.sin(q) * r);
    else g.lineTo(Math.cos(q) * r, Math.sin(q) * r);
  }
  g.fillStyle = 'rgba(0,22,11,0.92)';
  g.fill();
  g.strokeStyle = phosphor(0.9);
  g.lineWidth = Math.max(1.5, r * 0.06);
  g.stroke();
  g.rotate(t * 0.25);
  g.setLineDash(dash);
  g.strokeStyle = phosphor(0.35);
  g.lineWidth = Math.max(1, r * 0.03);
  g.beginPath();
  g.arc(0, 0, r * 1.45, 0, TAU);
  g.stroke();
  g.setLineDash(NO_DASH);
  g.rotate(-t * 0.25);
  g.font = `600 ${fs}px ${MONO}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = phosphor(0.95);
  g.fillText('localhost', 0, 0);
  g.restore();
}

/**
 * Faint dotted ellipses where the nodes sit, like the range rings of a network map. `inner` (0..1) fades in the
 * inner ring when there are two; `alpha` fades both out when the network is empty.
 */
export function drawRingGuides(
  g: CanvasRenderingContext2D, c: Point, rx: number, ry: number, inner: number, alpha: number, dash: number[],
): void {
  if (!(rx > 0 && ry > 0) || !(alpha > 0.01)) return;
  g.globalAlpha = alpha;
  g.setLineDash(dash);
  g.lineWidth = 1;
  g.strokeStyle = phosphor(0.1);
  g.beginPath();
  g.ellipse(c.x, c.y, rx, ry, 0, 0, TAU);
  g.stroke();
  if (inner > 0.01) {
    g.strokeStyle = phosphor(0.07 * inner);
    g.beginPath();
    g.ellipse(c.x, c.y, rx * 0.6, ry * 0.6, 0, 0, TAU);
    g.stroke();
  }
  g.setLineDash(NO_DASH);
  g.globalAlpha = 1;
}

/** The most token packets one link carries, and the most on the whole network. */
export const MAX_PACKETS = 8;
export const MAX_PACKETS_TOTAL = 150;

/** Packets on a link for `tpm` tokens per minute: 1 at 100/min, 4 at 1000/min, 8 from about 40000/min; 0 for no rate. */
export function packetCount(tpm: number): number {
  if (!(tpm > 0)) return 0;
  return Math.min(MAX_PACKETS, Math.max(1, Math.round(1 + 2.5 * Math.log10(tpm / 100))));
}

/** Seconds a packet takes from node to hub: slow at a low rate, 1.1 s at the fastest. */
export const packetTravelS = (tpm: number) => clamp(3.2 - (0.35 * tpm) / 1000, 1.1, 3.2);

/**
 * Scales the per-link packet counts down proportionally so they sum to at most `total`, keeping at least 1 for
 * every link that had any (when there are more such links than `total`, they keep 1 each). Under the cap the
 * counts are returned as they are.
 */
export function capPackets(counts: readonly number[], total = MAX_PACKETS_TOTAL): number[] {
  let sum = 0;
  for (const c of counts) sum += c;
  if (sum <= total) return counts.slice();
  const k = total / sum;
  const out = counts.map((c) => (c > 0 ? Math.max(1, Math.floor(c * k)) : 0));
  let over = out.reduce((a, b) => a + b, 0) - total;
  while (over > 0) {
    // trim the largest link first, one packet at a time, never below 1
    let big = -1;
    for (let i = 0; i < out.length; i++) if (out[i] > 1 && (big < 0 || out[i] > out[big])) big = i;
    if (big < 0) break;
    out[big]--;
    over--;
  }
  return out;
}

/** How the packet level of a link eases: packets per second added or removed (a change takes about 0.5 s). */
export const PACKET_RAMP = 12;

/** The order slots fill in, so any count is spread over the link rather than bunched at one end. */
const SLOT_ORDER = [0, 4, 2, 6, 1, 5, 3, 7];

export interface LinkStyle {
  look: NodeLook; hue: number; alpha: number; t: number; phase: number;
  /** Seconds since the latest tool call of this agent (a bright packet runs node → hub), or Infinity. */
  sinceTool: number;
  /**
   * Token packets on this link (0..8, eased, so a fractional last packet is partly faded in) and how far they
   * have travelled (cycles). Left out (an old server without rates), a working link keeps two decorative packets
   * flowing out instead.
   */
  packets?: number; packetPhase?: number;
}

/**
 * The link from the hub edge to a node. Working: a flowing dashed line with token packets travelling in to the hub
 * (two decorative ones travelling out when the rate is unknown), plus a bright packet back to the hub right after
 * each tool call. Waiting: a frozen amber dashed line (paused, waiting
 * for input). Idle: a faint solid line. Draws additively.
 */
export function drawLink(
  g: CanvasRenderingContext2D, hub: Point, hubR: number, x: number, y: number, nodeR: number,
  o: LinkStyle, dash: number[], s: number,
): void {
  const dx = x - hub.x;
  const dy = y - hub.y;
  const len = Math.hypot(dx, dy);
  if (!(len > hubR * 1.6 + nodeR) || !(o.alpha > 0.005)) return;
  const ux = dx / len;
  const uy = dy / len;
  const x0 = hub.x + ux * hubR * 1.6;
  const y0 = hub.y + uy * hubR * 1.6;
  const x1 = x - ux * nodeR * 1.6;
  const y1 = y - uy * nodeR * 1.6;
  g.globalAlpha = o.alpha;
  g.lineWidth = Math.max(1, 0.35 * s);
  if (o.look === 'working' || o.look === 'waiting') {
    g.setLineDash(dash);
    g.lineDashOffset = o.look === 'working' ? -o.t * 9 * s : 0;
  }
  g.strokeStyle = nodeColor(o.look, o.hue, o.look === 'idle' ? 0.16 : o.look === 'waiting' ? 0.4 : 0.42);
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
  g.setLineDash(NO_DASH);
  if (o.look !== 'working') return;
  const ps = Math.max(2, 0.75 * s);
  g.fillStyle = nodeColor('working', o.hue, 0.9, 10);
  if (o.packets === undefined) {
    for (let k = 0; k < 2; k++) {
      const u = (o.t * 0.32 + k * 0.5 + o.phase * 0.1) % 1;
      g.globalAlpha = o.alpha * Math.sin(u * Math.PI);
      g.fillRect(x0 + (x1 - x0) * u - ps / 2, y0 + (y1 - y0) * u - ps / 2, ps, ps);
    }
  } else {
    // token packets, node → hub: a core and a faint halo each (no shadowBlur), fading in and out along the link
    const base = (o.packetPhase ?? 0) + o.phase * 0.1;
    const gs = ps * 2.4;
    for (let j = 0; j < MAX_PACKETS; j++) {
      const level = clamp(o.packets - j, 0, 1);
      if (!(level > 0.01)) break;
      const u = (base + SLOT_ORDER[j] / MAX_PACKETS) % 1;   // 0 at the node, 1 at the hub
      const px = x1 + (x0 - x1) * u;
      const py = y1 + (y0 - y1) * u;
      const a = o.alpha * level * Math.sin(u * Math.PI);
      g.globalAlpha = a * 0.28;
      g.fillRect(px - gs / 2, py - gs / 2, gs, gs);
      g.globalAlpha = a;
      g.fillRect(px - ps / 2, py - ps / 2, ps, ps);
    }
  }
  if (o.sinceTool < 0.9) {
    // the tool call's result travelling home
    const u = 1 - o.sinceTool / 0.9;
    const px = x0 + (x1 - x0) * u;
    const py = y0 + (y1 - y0) * u;
    g.globalAlpha = o.alpha;
    g.fillStyle = 'rgba(220,255,232,0.95)';
    g.fillRect(px - ps * 0.8, py - ps * 0.8, ps * 1.6, ps * 1.6);
    g.globalAlpha = o.alpha * 0.35;
    g.fillStyle = nodeColor('working', o.hue, 1, 15);
    g.fillRect(px - ps * 1.8, py - ps * 1.8, ps * 3.6, ps * 3.6);
  }
  g.globalAlpha = 1;
}

/**
 * The node marker: a square with a soft glow. Working nodes breathe and flash on each tool call, fresh waiting
 * ones are amber with a square ring expanding slowly (the old amber monitor), idle ones are a dim hollow square.
 */
export function drawMarker(
  g: CanvasRenderingContext2D, x: number, y: number, r: number, look: NodeLook, hue: number, alpha: number,
  t: number, phase: number, sinceTool: number,
): void {
  if (!(alpha > 0.005)) return;
  const flash = sinceTool < 0.5 ? 1 - sinceTool / 0.5 : 0;
  const breathe = look === 'working' ? 0.5 + 0.5 * Math.sin(t * 2.2 + phase) : 0;
  g.globalAlpha = alpha;
  g.globalCompositeOperation = 'lighter';
  const gr = r * (look === 'idle' ? 2.6 : 4.2);
  const glowA = look === 'idle' ? 0.12 : look === 'waiting' ? 0.42 : 0.3 + 0.12 * breathe + 0.25 * flash;
  const glow = g.createRadialGradient(x, y, 0, x, y, gr);
  glow.addColorStop(0, nodeColor(look, hue, glowA));
  glow.addColorStop(1, nodeColor(look, hue, 0));
  g.fillStyle = glow;
  g.fillRect(x - gr, y - gr, gr * 2, gr * 2);
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = 'rgba(0,14,7,0.9)';
  g.fillRect(x - r, y - r, r * 2, r * 2);
  g.lineWidth = Math.max(1, r * 0.22);
  g.strokeStyle = nodeColor(look, hue, look === 'idle' ? 0.55 : 1);
  g.strokeRect(x - r, y - r, r * 2, r * 2);
  if (look !== 'idle') {
    const ir = r * (look === 'waiting' ? 0.5 : 0.42 + 0.12 * breathe + 0.2 * flash);
    g.fillStyle = nodeColor(look, hue, 1, 12 * flash);
    g.fillRect(x - ir, y - ir, ir * 2, ir * 2);
  }
  if (look === 'waiting') {
    const ph = (t * 0.55 + phase * 0.1) % 1;
    const e = r * (1.3 + ph * 2.2);
    g.globalAlpha = alpha * (1 - ph) * 0.7;
    g.lineWidth = Math.max(1, r * 0.15);
    g.strokeStyle = nodeColor('waiting', hue, 1);
    g.strokeRect(x - e, y - e, e * 2, e * 2);
  }
  g.globalAlpha = 1;
}

/** Length of a sub-agent branch in node radii. */
export const BRANCH_R = 4.2;

/**
 * Sub-agents as small branches growing outwards from the node (away from the hub, at angle `ang`): a line and a
 * tiny square, bright and blinking for active sub-agents, dim for finished ones. At most 4 are drawn.
 */
export function drawBranches(
  g: CanvasRenderingContext2D, x: number, y: number, r: number, ang: number, subs: SceneAgent['subagents'],
  look: NodeLook, hue: number, alpha: number, t: number,
): void {
  const n = Math.min(4, subs.length);
  if (n === 0 || !(alpha > 0.005)) return;
  const L = r * BRANCH_R;
  g.lineWidth = Math.max(1, r * 0.14);
  for (let k = 0; k < n; k++) {
    const a2 = ang + (k - (n - 1) / 2) * 0.5;
    const ex = x + Math.cos(a2) * L;
    const ey = y + Math.sin(a2) * L;
    const on = subs[k].active;
    g.globalAlpha = alpha * (on ? 0.6 : 0.3);
    g.strokeStyle = nodeColor(look, hue, 1);
    g.beginPath();
    g.moveTo(x + Math.cos(a2) * r * 1.3, y + Math.sin(a2) * r * 1.3);
    g.lineTo(ex, ey);
    g.stroke();
    g.globalAlpha = alpha * (on ? 0.7 + 0.3 * Math.sin(t * 4 + k * 1.7) : 0.35);
    g.fillStyle = nodeColor(look, hue, 1, on ? 10 : -10);
    const q = r * 0.45;
    g.fillRect(ex - q, ey - q, q * 2, q * 2);
  }
  g.globalAlpha = 1;
}
