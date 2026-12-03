import type { AgentState } from '../../../shared/model.js';

export interface JellyStyle {
  /** Project hue; ignored for waiting (amber). */
  hue: number;
  state: AgentState;
  /** Waiting for 8 h or more: dim amber, no pulse, resting on the floor. */
  parked: boolean;
  /** Number of small fish circling the jelly (active sub-agents). */
  subagents: number;
  /** Per-agent phase offset (radians-ish), so jellies do not pulse in sync. */
  phase: number;
  /** Time in seconds. */
  t: number;
  /** 0..1, multiplied into everything drawn. */
  alpha: number;
}

// Amber `hsl(38 100% 62%)` (AMBER in shared/color.ts) split into components so alpha can vary.
const AMBER_H = 38;
const TAU = Math.PI * 2;

interface Look {
  /** Fixed hue (amber for waiting); undefined = the project hue. */
  h?: number; s: number; l: number;
  glow: number; glowR: number;   // glow alpha at the centre, glow radius in r
  bellTop: number; bellRim: number; tentacle: number;
  sway: number;                  // tentacle sway speed
  pulse: number;                 // 0 = no pulse, otherwise pulse speed (rad/s)
  squash: number;                // bell squash at full pulse
}

const PARKED: Readonly<Look> = { h: AMBER_H, s: 70, l: 52, glow: 0.2, glowR: 2.4, bellTop: 0.5, bellRim: 0.1, tentacle: 0.2, sway: 0.15, pulse: 0, squash: 0 };
const WAITING: Readonly<Look> = { h: AMBER_H, s: 100, l: 62, glow: 0.5, glowR: 3.2, bellTop: 0.98, bellRim: 0.32, tentacle: 0.6, sway: 0.6, pulse: 2.2, squash: 0.08 };
const IDLE: Readonly<Look> = { s: 30, l: 62, glow: 0.15, glowR: 2.2, bellTop: 0.42, bellRim: 0.08, tentacle: 0.24, sway: 0.25, pulse: 0, squash: 0 };
const WORKING: Readonly<Look> = { s: 90, l: 65, glow: 0.4, glowR: 3, bellTop: 0.95, bellRim: 0.25, tentacle: 0.55, sway: 1, pulse: 3.2, squash: 0.12 };

/** The (shared, read-only) look for a style; the hue to draw with is `k.h ?? o.hue`. */
function look(o: JellyStyle): Readonly<Look> {
  if (o.state === 'waiting') return o.parked ? PARKED : WAITING;
  return o.state === 'idle' ? IDLE : WORKING;
}

const TENTACLES = 8;
const SCALLOPS = 12;

/** Height of the bell's underside at u in -1..1 (fraction of r): a shallow curve sagging 0.14 r in the middle. */
const rimY = (u: number) => 0.14 * (1 - u * u);

/** The underside from (r, 0) back to (-r, 0) as small scallops. Appends to the current path. */
function scallops(g: CanvasRenderingContext2D, r: number): void {
  for (let i = 1; i <= SCALLOPS; i++) {
    const u0 = 1 - ((i - 1) * 2) / SCALLOPS;
    const u1 = 1 - (i * 2) / SCALLOPS;
    const um = (u0 + u1) / 2;
    g.quadraticCurveTo(um * r, (rimY(um) + 0.09) * r, u1 * r, rimY(u1) * r);
  }
}

/**
 * One smooth, swaying strand from (x0, y0), `len` r long, drawn as quadratic curves through the midpoints of
 * `segs` points. `spread` (in r) bends it sideways along its length (parked strands fan out on the floor).
 */
function strand(
  g: CanvasRenderingContext2D, x0: number, y0: number, r: number, k: Readonly<Look>, o: JellyStyle,
  i: number, spread: number, len: number, segs: number,
): void {
  let px = x0;
  let py = y0;
  g.beginPath();
  g.moveTo(px, py);
  for (let j = 1; j <= segs; j++) {
    const f = j / segs;
    const wave = Math.sin(o.t * 2 * k.sway + j * 0.75 + i * 1.3 + o.phase) * r * 0.16 * (f + 0.25);
    const nx = x0 + wave + spread * f * r * 2;
    const ny = y0 + f * len * r;
    if (j === 1) g.lineTo((px + nx) / 2, (py + ny) / 2);
    else g.quadraticCurveTo(px, py, (px + nx) / 2, (py + ny) / 2);
    px = nx;
    py = ny;
  }
  g.lineTo(px, py);
  g.stroke();
}

const hsla = (h: number, k: Readonly<Look>, a: number, dl = 0) => `hsla(${h} ${k.s}% ${Math.min(100, k.l + dl)}% / ${a})`;

/**
 * A glowing jellyfish centred on the bell at (x, y) with bell radius `r`; tentacles hang about 2r below.
 * Working jellies pulse and swim, fresh waiting ones are amber with expanding rings, idle ones are dim in a
 * muted project colour, and parked ones rest on the floor in dim amber without any pulse. Draws with
 * `globalAlpha = o.alpha` and restores the context state. Used by the deep sea and the reef themes.
 */
export function drawJelly(g: CanvasRenderingContext2D, x: number, y: number, r: number, o: JellyStyle): void {
  if (!(r > 0) || !(o.alpha > 0)) return;
  const k = look(o);
  const h = k.h ?? o.hue;
  const t = o.t;
  const resting = o.state === 'waiting' && o.parked;
  const pulse = k.pulse > 0 ? 0.5 + 0.5 * Math.sin(t * k.pulse + o.phase) : 0;
  const fresh = o.state === 'waiting' && !o.parked;

  g.save();
  g.globalAlpha = Math.min(1, o.alpha);

  // glow (and the rings of a fresh waiting jelly), additive
  g.globalCompositeOperation = 'lighter';
  const glowA = k.glow * (k.pulse > 0 ? 0.75 + 0.25 * pulse : 1);
  const gr = r * k.glowR;
  const gl = g.createRadialGradient(x, y, 0, x, y, gr);
  gl.addColorStop(0, hsla(h, k, glowA));
  gl.addColorStop(0.45, hsla(h, k, glowA * 0.35));
  gl.addColorStop(1, hsla(h, k, 0));
  g.fillStyle = gl;
  g.beginPath();
  g.arc(x, y, gr, 0, TAU);
  g.fill();
  if (fresh) {
    g.lineWidth = Math.max(1, r / 11);
    for (let i = 0; i < 2; i++) {
      const ph = (t * 0.55 + i * 0.5 + o.phase * 0.1) % 1;
      g.strokeStyle = hsla(h, k, (1 - ph) * (1 - ph) * 0.8, 6);
      g.beginPath();
      g.arc(x, y - r * 0.1, r * (1.05 + ph * 1.45), 0, TAU);
      g.stroke();
    }
  }
  g.globalCompositeOperation = 'source-over';

  // tentacles: thin marginal strands from the rim and two thicker, frilly oral arms in the middle
  const sq = 1 + k.squash * pulse;
  const reach = o.state === 'idle' ? 1.5 : 1.9;   // idle jellies hang relaxed, clear of the floor
  g.strokeStyle = hsla(h, k, k.tentacle, 8);
  g.lineCap = 'round';
  for (let i = 0; i < TENTACLES; i++) {
    const u = (i / (TENTACLES - 1)) * 2 - 1;   // -1..1 across the rim
    const x0 = x + (u * r * 0.86) / sq;
    const y0 = y + rimY(u) * r * sq;
    g.lineWidth = Math.max(0.6, r / 26);
    strand(g, x0, y0, r, k, o, i, resting ? u * 0.5 : u * 0.06, resting ? 0.28 : (reach + 0.3 * Math.cos(i * 2.3)) * sq, 9);
  }
  g.lineWidth = Math.max(1, r / 8);
  g.strokeStyle = hsla(h, k, k.tentacle * 0.9, 12);
  for (let i = 0; i < 2; i++) {
    const u = i === 0 ? -0.14 : 0.14;
    strand(g, x + u * r, y + r * 0.12 * sq, r, k, o, 10 + i, resting ? u * 2 : u * 0.3, resting ? 0.2 : reach * 0.75 * sq, 7);
  }

  // bell: a dome with a soft bright crown and a scalloped rim, squashed by the pulse
  g.translate(x, y);
  g.scale(1 / sq, sq * (resting ? 0.8 : 1));
  const bell = g.createRadialGradient(0, -r * 0.45, r * 0.08, 0, 0, r);
  bell.addColorStop(0, hsla(h, k, k.bellTop, 14));
  bell.addColorStop(0.55, hsla(h, k, k.bellTop * 0.55));
  bell.addColorStop(1, hsla(h, k, k.bellRim));
  g.fillStyle = bell;
  g.beginPath();
  g.ellipse(0, 0, r, r * 0.8, 0, Math.PI, 0);
  scallops(g, r);
  g.fill();
  // four faint petals (gonads) around the crown, as on a moon jelly seen from the side
  g.fillStyle = hsla(h, k, k.bellTop * 0.16, 26);
  g.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = (i * TAU) / 4 + Math.PI / 4;
    g.moveTo(0, -r * 0.36);
    g.ellipse(Math.cos(a) * r * 0.13, -r * 0.36 + Math.sin(a) * r * 0.06, r * 0.14, r * 0.05, a, 0, TAU);
  }
  g.fill();
  // rim and a highlight on the crown
  g.strokeStyle = hsla(h, k, k.bellTop * 0.6, 16);
  g.lineWidth = Math.max(0.8, r / 22);
  g.beginPath();
  g.moveTo(r, 0);
  scallops(g, r);
  g.stroke();
  g.strokeStyle = `rgba(255,255,255,${0.28 * k.bellTop})`;
  g.lineWidth = Math.max(0.8, r / 14);
  g.beginPath();
  g.ellipse(0, 0, r * 0.72, r * 0.56, 0, Math.PI * 1.18, Math.PI * 1.45);
  g.stroke();
  g.restore();

  if (o.subagents > 0) drawFish(g, x, y, r, o);
}

/** Small fish circling the jelly, one per sub-agent. */
function drawFish(g: CanvasRenderingContext2D, x: number, y: number, r: number, o: JellyStyle): void {
  const n = Math.min(o.subagents, 8);
  const fr = Math.max(2.5, r * 0.2);
  const bright = `hsla(${o.hue} 100% 82% / 0.95)`;
  // one glow for all fish: gradients live in user space, so it follows each fish's translate
  const halo = g.createRadialGradient(0, 0, 0, 0, 0, fr * 2.4);
  halo.addColorStop(0, `hsla(${o.hue} 100% 70% / 0.35)`);
  halo.addColorStop(1, `hsla(${o.hue} 100% 70% / 0)`);
  for (let i = 0; i < n; i++) {
    const ang = o.t * 1.3 + (i * TAU) / n + o.phase;
    const fx = x + Math.cos(ang) * r * 1.9;
    const fy = y + r * 0.5 + Math.sin(ang) * r * 0.85;
    g.save();
    g.globalAlpha = Math.min(1, o.alpha);
    g.translate(fx, fy);
    g.rotate(ang + Math.PI / 2);
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = halo;
    g.beginPath();
    g.arc(0, 0, fr * 2.4, 0, TAU);
    g.fill();
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = bright;
    g.beginPath();
    g.ellipse(0, 0, fr, fr * 0.48, 0, 0, TAU);
    g.fill();
    g.beginPath();
    g.moveTo(-fr * 0.8, 0);
    g.lineTo(-fr * 1.8, -fr * 0.6);
    g.lineTo(-fr * 1.8, fr * 0.6);
    g.fill();
    g.restore();
  }
}
