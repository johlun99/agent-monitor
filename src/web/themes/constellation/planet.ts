// Planets (agents), their comet tails, waiting rings and moons (sub-agents).
import { AMBER } from '../../../shared/color.js';
import type { GlowCache, PlanetLook } from './glow.js';

const TAU = Math.PI * 2;

/** Tail length in points (one per frame) while the agent works. */
export const TRAIL_POINTS = 40;

/** Seconds between two recorded tail points, so the tail is as long at any frame rate. */
const TRAIL_STEP_S = 1 / 30;

/** A ring buffer of the last positions: x, y pairs, `head` = index of the newest pair. */
export interface Trail { pts: Float32Array; head: number; len: number; acc: number }

export function newTrail(): Trail {
  return { pts: new Float32Array(TRAIL_POINTS * 2), head: 0, len: 0, acc: 0 };
}

/**
 * Records (x, y) every TRAIL_STEP_S. The tail grows to TRAIL_POINTS while `grow`, otherwise it shrinks by two
 * points per step (it is gone in about 0.7 s).
 */
export function pushTrail(tr: Trail, x: number, y: number, grow: boolean, dt: number): void {
  tr.acc += dt;
  if (tr.acc < TRAIL_STEP_S) return;
  tr.acc = Math.min(tr.acc - TRAIL_STEP_S, TRAIL_STEP_S);
  tr.head = (tr.head + 1) % TRAIL_POINTS;
  tr.pts[tr.head * 2] = x;
  tr.pts[tr.head * 2 + 1] = y;
  tr.len = grow ? Math.min(TRAIL_POINTS, tr.len + 1) : Math.max(0, tr.len - 2);
}

// scratch for the tail outline: a point and a unit normal per tail point (+ the planet itself)
const TX = new Float32Array(TRAIL_POINTS + 1);
const TY = new Float32Array(TRAIL_POINTS + 1);
const NX = new Float32Array(TRAIL_POINTS + 1);
const NY = new Float32Array(TRAIL_POINTS + 1);

/**
 * The comet tail: a ribbon through the recorded points ending at the planet (hx, hy), tapering from 0.85 r at
 * the planet to nothing and fading out along a gradient (`head` colour at the planet, `tail` at the end).
 */
export function drawTrail(
  g: CanvasRenderingContext2D, tr: Trail, hx: number, hy: number, r: number, head: string, tail: string, alpha: number,
): void {
  const n = tr.len;
  if (n < 2 || alpha <= 0.01) return;
  const m = n + 1;
  for (let i = 0; i < n; i++) {
    const k = (tr.head - (n - 1 - i) + TRAIL_POINTS) % TRAIL_POINTS;
    TX[i] = tr.pts[k * 2];
    TY[i] = tr.pts[k * 2 + 1];
  }
  TX[n] = hx;
  TY[n] = hy;
  let nx = 0;
  let ny = 1;
  for (let i = 0; i < m; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(m - 1, i + 1);
    const dx = TX[b] - TX[a];
    const dy = TY[b] - TY[a];
    const len = Math.hypot(dx, dy);
    if (len > 1e-6) { nx = -dy / len; ny = dx / len; }
    NX[i] = nx;
    NY[i] = ny;
  }
  const grad = g.createLinearGradient(TX[0], TY[0], hx, hy);
  grad.addColorStop(0, tail);
  grad.addColorStop(1, head);
  g.save();
  g.globalCompositeOperation = 'lighter';
  g.globalAlpha = alpha;
  g.fillStyle = grad;
  g.beginPath();
  for (let i = 0; i < m; i++) {
    const w = r * 0.85 * Math.pow(i / (m - 1), 1.3);
    if (i === 0) g.moveTo(TX[i] + NX[i] * w, TY[i] + NY[i] * w);
    else g.lineTo(TX[i] + NX[i] * w, TY[i] + NY[i] * w);
  }
  for (let i = m - 1; i >= 0; i--) {
    const w = r * 0.85 * Math.pow(i / (m - 1), 1.3);
    g.lineTo(TX[i] - NX[i] * w, TY[i] - NY[i] * w);
  }
  g.closePath();
  g.fill();
  g.restore();
}

/** How big each look is, relative to the planet radius. */
export const LOOK_SCALE: Record<PlanetLook, number> = { working: 1, waiting: 1.1, idle: 0.75, parked: 0.6 };
/** How far each look's glow reaches, in planet radii. */
const GLOW_R: Record<PlanetLook, number> = { working: 3, waiting: 3.4, idle: 2.2, parked: 2.2 };
/** Opacity of the sphere per look. */
const BODY_A: Record<PlanetLook, number> = { working: 1, waiting: 1, idle: 0.75, parked: 0.6 };

/**
 * A planet at (x, y) with radius r: an additive glow, then a sphere lit from its sun at (sx, sy). Waiting
 * planets get two pulsing amber rings expanding from them; parked ones are small, dim and still (no rings).
 */
export function drawPlanet(
  g: CanvasRenderingContext2D, glows: GlowCache, x: number, y: number, r: number, sx: number, sy: number,
  look: PlanetLook, hue: number, alpha: number, t: number, phase: number,
): void {
  if (alpha <= 0.01 || r <= 0) return;
  g.save();
  g.translate(x, y);
  if (look === 'waiting') {
    g.strokeStyle = AMBER;
    g.lineWidth = Math.max(1.2, r * 0.18);
    for (let q = 0; q < 2; q++) {
      const ph = (t * 0.55 + q * 0.5 + phase * 0.1) % 1;
      g.globalAlpha = alpha * (1 - ph) * (1 - ph) * 0.85;
      g.beginPath();
      g.arc(0, 0, r * (1.4 + ph * 3.2), 0, TAU);
      g.stroke();
    }
  }
  g.globalCompositeOperation = 'lighter';
  const pulse = look === 'working' ? 1 + 0.08 * Math.sin(t * 3 + phase) : look === 'waiting' ? 1 + 0.15 * Math.sin(t * 2.4 + phase) : 1;
  const gr = r * GLOW_R[look] * pulse;
  g.globalAlpha = alpha;
  g.fillStyle = glows.get(g, `glow-${look}`, hue);
  g.save();
  g.scale(gr, gr);
  g.beginPath();
  g.arc(0, 0, 1, 0, TAU);
  g.fill();
  g.restore();
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = alpha * BODY_A[look];
  g.fillStyle = glows.get(g, `body-${look}`, hue);
  g.rotate(Math.atan2(sy - y, sx - x));
  g.scale(r, r);
  g.beginPath();
  g.arc(0, 0, 1, 0, TAU);
  g.fill();
  g.restore();
}

/**
 * `n` moons (active sub-agents) circling a planet at (x, y) on a small tilted orbit; the ones behind the planet
 * are drawn dimmer. Call after the planet.
 */
export function drawMoons(g: CanvasRenderingContext2D, x: number, y: number, r: number, n: number, color: CanvasGradient | string, alpha: number, t: number, phase: number): void {
  if (n <= 0 || alpha <= 0.01) return;
  const shown = Math.min(n, 6);
  const or = r * 2.1;
  const mr = Math.max(1.2, r * 0.26);
  g.fillStyle = color;
  for (let q = 0; q < shown; q++) {
    const a = t * 1.6 + phase + (q * TAU) / shown;
    const behind = Math.sin(a) < 0;
    g.globalAlpha = alpha * (behind ? 0.45 : 0.95);
    g.beginPath();
    g.arc(x + Math.cos(a) * or, y + Math.sin(a) * or * 0.5, mr, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
}
