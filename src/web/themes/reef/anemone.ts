// The reef's scenery: a glowing anemone and the rock ledge it grows on.

const TAU = Math.PI * 2;
const TENTACLES = 11;

/** Height of the anemone's tentacle tips above its base, relative to its width (the longest tentacle). */
export const ANEMONE_HEIGHT = 0.9;

export interface AnemoneStyle {
  /** Project hue. */
  hue: number;
  /** Time in seconds. */
  t: number;
  /** 0..1: how lively it is (1 while any of the project's agents works), eased by the caller. */
  active: number;
  /** 0..1, multiplied into everything drawn (the project's fade in / out). */
  alpha: number;
  /** Per-project phase so neighbouring anemones do not sway in step. */
  phase: number;
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/**
 * A glowing anemone with its base centred on (x, y) and `w` wide: a soft halo and eleven swaying tentacles with a
 * bright bead at each tip. Livelier (brighter, faster) with `active`. Restores the context state.
 */
export function drawAnemone(g: CanvasRenderingContext2D, x: number, y: number, w: number, o: AnemoneStyle): void {
  if (!(w > 0) || !(o.alpha > 0)) return;
  const act = o.active;
  g.save();
  g.globalAlpha = Math.min(1, o.alpha);
  g.globalCompositeOperation = 'lighter';
  g.lineCap = 'round';
  const gy = y - w * 0.3;
  const gr = w * 1.5;
  const gl = g.createRadialGradient(x, gy, 0, x, gy, gr);
  gl.addColorStop(0, `hsla(${o.hue} 90% 60% / ${lerp(0.16, 0.36, act)})`);
  gl.addColorStop(0.5, `hsla(${o.hue} 90% 55% / ${lerp(0.05, 0.12, act)})`);
  gl.addColorStop(1, `hsla(${o.hue} 90% 55% / 0)`);
  g.fillStyle = gl;
  g.beginPath();
  g.arc(x, gy, gr, 0, TAU);
  g.fill();

  const speed = lerp(0.6, 1.6, act);
  const stroke = `hsla(${o.hue} 95% ${lerp(52, 68, act)}% / ${lerp(0.42, 0.8, act)})`;
  const bead = `hsla(${o.hue} 100% 85% / ${lerp(0.4, 0.9, act)})`;
  g.lineWidth = Math.max(1.2, w * 0.06);
  g.strokeStyle = stroke;
  g.beginPath();
  for (let i = 0; i < TENTACLES; i++) {
    const u = i / (TENTACLES - 1) - 0.5;
    const bx = x + u * w * 1.4;
    const len = w * ANEMONE_HEIGHT * (0.62 + 0.38 * Math.cos(u * 3));
    const sway = Math.sin(o.t * speed + i * 0.7 + o.phase) * w * 0.12;
    g.moveTo(bx, y);
    g.quadraticCurveTo(bx + u * w * 0.4, y - len * 0.6, bx + u * w * 0.5 + sway, y - len);
  }
  g.stroke();
  g.fillStyle = bead;
  const br = Math.max(1.2, w * 0.045);
  g.beginPath();
  for (let i = 0; i < TENTACLES; i++) {
    const u = i / (TENTACLES - 1) - 0.5;
    const len = w * ANEMONE_HEIGHT * (0.62 + 0.38 * Math.cos(u * 3));
    const sway = Math.sin(o.t * speed + i * 0.7 + o.phase) * w * 0.12;
    const ex = x + u * w * 1.4 + u * w * 0.5 + sway;
    g.moveTo(ex + br, y - len);
    g.arc(ex, y - len, br, 0, TAU);
  }
  g.fill();
  g.restore();
}

/**
 * The rock ledge under an anemone: a dark slab with a lumpy top at `y` (the anemone's base), `half` wide on each
 * side of `x` and `thick` tall, with a faint rim light in the project hue. Restores the context state.
 */
export function drawLedge(
  g: CanvasRenderingContext2D, x: number, y: number, half: number, thick: number, hue: number, alpha: number, phase: number,
): void {
  if (!(half > 0) || !(alpha > 0)) return;
  const STEPS = 14;
  g.save();
  g.globalAlpha = Math.min(1, alpha);
  const topAt = (u: number) => y + thick * 0.06 + Math.sin(u * 5 + phase) * thick * 0.05 + Math.sin(u * 13 + phase * 2) * thick * 0.025;
  const body = g.createLinearGradient(0, y, 0, y + thick);
  body.addColorStop(0, `hsl(${hue} 28% 17%)`);
  body.addColorStop(0.45, `hsl(${hue} 30% 9%)`);
  body.addColorStop(1, 'rgba(2,6,14,0.9)');
  g.fillStyle = body;
  g.beginPath();
  g.moveTo(x - half, y + thick * 0.55);
  for (let i = 0; i <= STEPS; i++) {
    const u = (i / STEPS) * 2 - 1;
    // the ends taper down so the slab reads as a ledge and not a plank
    const edge = Math.pow(Math.abs(u), 6);
    g.lineTo(x + u * half, topAt(u) + edge * thick * 0.45);
  }
  g.quadraticCurveTo(x + half * 0.9, y + thick * 1.05, x + half * 0.5, y + thick);
  g.quadraticCurveTo(x, y + thick * 1.12, x - half * 0.5, y + thick);
  g.quadraticCurveTo(x - half * 0.9, y + thick * 1.05, x - half, y + thick * 0.55);
  g.fill();
  // rim light along the top, brightest under the anemone
  const rim = g.createLinearGradient(x - half, 0, x + half, 0);
  rim.addColorStop(0, `hsla(${hue} 60% 60% / 0)`);
  rim.addColorStop(0.5, `hsla(${hue} 70% 62% / 0.4)`);
  rim.addColorStop(1, `hsla(${hue} 60% 60% / 0)`);
  g.strokeStyle = rim;
  g.lineWidth = Math.max(1.2, thick * 0.05);
  g.lineJoin = 'round';
  g.beginPath();
  for (let i = 0; i <= STEPS; i++) {
    const u = (i / STEPS) * 2 - 1;
    const edge = Math.pow(Math.abs(u), 6);
    const px = x + u * half;
    const py = topAt(u) + edge * thick * 0.45;
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.stroke();
  g.restore();
}
