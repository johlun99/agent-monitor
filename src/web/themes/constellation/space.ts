// Deep space behind the systems: a dark gradient with star dust, drifting nebulae and twinkling stars.
import type { Viewport } from '../../layout/viewport.js';
import type { Layer, ThemeEnv } from '../theme.js';

export interface SpaceBackground {
  resize(v: Viewport): void;
  /** Draws space over the whole view, in CSS px. */
  render(g: CanvasRenderingContext2D, t: number): void;
}

/** The deep layer runs at half the CSS size, the (blurry anyway) nebula layer at a quarter. */
const DEEP_SCALE = 0.5;
const NEB_SCALE = 0.25;
/** The nebula layer is this much larger than the view on each side, so its drift never shows an edge. */
const NEB_MARGIN = 0.05;
const TAU = Math.PI * 2;
const TWINKLE_BUCKETS = 4;
const GLINTS = 9;

/** Deterministic pseudo random in [0,1) for index i and channel c, so space looks the same on every load. */
function rnd(i: number, c: number): number {
  const v = Math.sin(i * 127.1 + c * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

/** Nebulae: x, y (fractions of the view), radius (fraction of the long side), colour. */
const NEBULAE: [number, number, number, string][] = [
  [0.22, 0.3, 0.42, 'rgba(120,60,200,0.24)'],
  [0.78, 0.68, 0.46, 'rgba(30,110,200,0.22)'],
  [0.56, 0.12, 0.3, 'rgba(200,60,140,0.13)'],
  [0.12, 0.85, 0.34, 'rgba(40,150,170,0.12)'],
  [0.9, 0.18, 0.26, 'rgba(90,70,220,0.14)'],
];

/**
 * - `deep` layer (half resolution, painted on resize): the space gradient, a faint milky band, a vignette and
 *   static star dust.
 * - `neb` layer (quarter resolution, painted on resize): nebulae built from large glows and smaller cloudlets.
 *   Drawn additively every frame with a slow drift and breathing brightness.
 * - On the main context, sharp: twinkling stars batched into one path per brightness bucket, a few bright
 *   glints with spikes, and now and then a shooting star. All positions are pure functions of `t`.
 */
export function createSpaceBackground(env: ThemeEnv): SpaceBackground {
  const deep: Layer = env.createLayer(1, 1);
  const neb: Layer = env.createLayer(1, 1);
  let v: Viewport = { w: 1, h: 1, dpr: 1, orientation: 'landscape', s: 1 / 360 };
  // per star: x, y (CSS px), radius (CSS px), twinkle speed, phase
  let stars = new Float32Array(0);
  let starN = 0;
  let tw = new Float32Array(0);

  function paintDeep() {
    const { w, h, s } = v;
    const c = deep.ctx;
    c.setTransform(DEEP_SCALE, 0, 0, DEEP_SCALE, 0, 0);
    const sky = c.createLinearGradient(0, 0, w * 0.3, h);
    sky.addColorStop(0, '#07051a');
    sky.addColorStop(0.5, '#04040f');
    sky.addColorStop(1, '#020209');
    c.fillStyle = sky;
    c.fillRect(0, 0, w, h);
    // a faint milky band across the view
    c.save();
    c.translate(w / 2, h / 2);
    c.rotate(v.orientation === 'portrait' ? -1.1 : -0.35);
    const len = Math.hypot(w, h);
    const band = c.createLinearGradient(0, -len * 0.12, 0, len * 0.12);
    band.addColorStop(0, 'rgba(120,130,200,0)');
    band.addColorStop(0.5, 'rgba(130,140,210,0.07)');
    band.addColorStop(1, 'rgba(120,130,200,0)');
    c.fillStyle = band;
    c.fillRect(-len / 2, -len * 0.12, len, len * 0.24);
    c.restore();
    // star dust, densest in the band
    const dust = Math.round(1400 * Math.min(3, (w * h) / (s * s) / (640 * 360)));
    c.fillStyle = 'rgb(200,210,255)';
    for (let i = 0; i < dust; i++) {
      c.globalAlpha = 0.08 + rnd(i, 3) * 0.3;
      const x = rnd(i, 1) * w;
      const y = rnd(i, 2) * h;
      const r = (0.25 + rnd(i, 4) * 0.45) * s * 0.5;
      c.fillRect(x, y, r * 2, r * 2);
    }
    c.globalAlpha = 1;
    const vig = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.6);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,4,0.6)');
    c.fillStyle = vig;
    c.fillRect(0, 0, w, h);
  }

  function paintNebulae() {
    const { w, h } = v;
    const mx = w * NEB_MARGIN;
    const my = h * NEB_MARGIN;
    const c = neb.ctx;
    c.setTransform(NEB_SCALE, 0, 0, NEB_SCALE, 0, 0);
    c.globalCompositeOperation = 'copy';
    c.fillStyle = 'rgba(0,0,0,0)';
    c.fillRect(0, 0, w + 2 * mx, h + 2 * my);
    c.globalCompositeOperation = 'lighter';
    const long = Math.max(w, h);
    const blob = (x: number, y: number, r: number, color: string, a: number) => {
      const gr = c.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, color);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      c.globalAlpha = a;
      c.fillStyle = gr;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    };
    NEBULAE.forEach(([nx, ny, nr, color], i) => {
      const cx = mx + nx * w;
      const cy = my + ny * h;
      blob(cx, cy, nr * long, color, 1);
      // cloudlets around each nebula give it some structure
      for (let j = 0; j < 9; j++) {
        const a = rnd(i * 31 + j, 5) * TAU;
        const d = rnd(i * 31 + j, 6) * nr * long * 0.55;
        blob(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.7, nr * long * (0.18 + rnd(i * 31 + j, 7) * 0.25), color, 0.9);
      }
    });
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
  }

  function drawStars(g: CanvasRenderingContext2D, t: number) {
    // twinkle value per star, then one path per brightness bucket
    for (let i = 0; i < starN; i++) {
      const o = i * 5;
      tw[i] = 0.5 + 0.5 * Math.sin(t * stars[o + 3] + stars[o + 4]);
    }
    g.fillStyle = 'rgb(235,240,255)';
    for (let b = 0; b < TWINKLE_BUCKETS; b++) {
      g.globalAlpha = 0.18 + (0.72 * (b + 0.5)) / TWINKLE_BUCKETS;
      g.beginPath();
      for (let i = 0; i < starN; i++) {
        if (Math.min(TWINKLE_BUCKETS - 1, Math.floor(tw[i] * TWINKLE_BUCKETS)) !== b) continue;
        const o = i * 5;
        const r = stars[o + 2];
        g.moveTo(stars[o] + r, stars[o + 1]);
        g.arc(stars[o], stars[o + 1], r, 0, TAU);
      }
      g.fill();
    }
    // bright glints with four spikes
    const s = v.s;
    g.strokeStyle = 'rgb(225,232,255)';
    g.lineWidth = Math.max(1, 0.3 * s);
    for (let i = 0; i < GLINTS; i++) {
      const x = rnd(i, 21) * v.w;
      const y = rnd(i, 22) * v.h;
      const k = 0.55 + 0.45 * Math.sin(t * (0.4 + rnd(i, 23) * 0.5) + i * 2.1);
      const len = (3 + rnd(i, 24) * 4) * s * k;
      g.globalAlpha = 0.5 * k;
      g.beginPath();
      g.moveTo(x - len, y); g.lineTo(x + len, y);
      g.moveTo(x, y - len); g.lineTo(x, y + len);
      g.stroke();
      g.globalAlpha = 0.9 * k;
      g.beginPath();
      g.arc(x, y, 0.7 * s, 0, TAU);
      g.fill();
    }
    g.globalAlpha = 1;
  }

  /** A shooting star in some 18 s periods, crossing in under a second. */
  function drawShootingStar(g: CanvasRenderingContext2D, t: number) {
    const period = 18;
    const n = Math.floor(t / period);
    if (rnd(n, 30) > 0.6) return;
    const u = (t - n * period - rnd(n, 31) * 10) / 0.9;
    if (u < 0 || u > 1) return;
    const { w, h, s } = v;
    const x0 = (0.15 + rnd(n, 32) * 0.7) * w;
    const y0 = rnd(n, 33) * h * 0.5;
    const dir = rnd(n, 34) < 0.5 ? -1 : 1;
    const dist = Math.min(w, h) * 0.35;
    const hx = x0 + dir * dist * u;
    const hy = y0 + dist * 0.45 * u;
    const tail = 40 * s * Math.sin(u * Math.PI);
    g.save();
    g.globalCompositeOperation = 'lighter';
    g.strokeStyle = 'rgb(220,230,255)';
    g.lineCap = 'round';
    for (let k = 0; k < 3; k++) {
      g.globalAlpha = (0.15 + k * 0.25) * Math.sin(u * Math.PI);
      g.lineWidth = (0.4 + k * 0.35) * s;
      const f = 1 - k * 0.3;
      g.beginPath();
      g.moveTo(hx - dir * tail * f * 0.9, hy - tail * f * 0.4);
      g.lineTo(hx, hy);
      g.stroke();
    }
    g.restore();
  }

  return {
    resize(next) {
      v = next;
      deep.resize(Math.max(1, Math.ceil(v.w * DEEP_SCALE)), Math.max(1, Math.ceil(v.h * DEEP_SCALE)));
      neb.resize(
        Math.max(1, Math.ceil(v.w * (1 + 2 * NEB_MARGIN) * NEB_SCALE)),
        Math.max(1, Math.ceil(v.h * (1 + 2 * NEB_MARGIN) * NEB_SCALE)),
      );
      const s = v.s;
      starN = Math.round(260 * Math.min(3, (v.w * v.h) / (s * s) / (640 * 360)));
      stars = new Float32Array(starN * 5);
      tw = new Float32Array(starN);
      for (let i = 0; i < starN; i++) {
        const z = rnd(i, 13);
        stars.set([rnd(i, 11) * v.w, rnd(i, 12) * v.h, (0.2 + z * z * 0.55) * s, 0.4 + rnd(i, 14) * 1.6, rnd(i, 15) * TAU], i * 5);
      }
      paintDeep();
      paintNebulae();
    },
    render(g, t) {
      const { w, h } = v;
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      g.drawImage(deep.canvas, 0, 0, w, h);
      const mx = w * NEB_MARGIN;
      const my = h * NEB_MARGIN;
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.85 + 0.15 * Math.sin(t * 0.07);
      g.drawImage(neb.canvas, -mx + Math.sin(t * 0.013) * mx * 0.7, -my + Math.cos(t * 0.011) * my * 0.7, w + 2 * mx, h + 2 * my);
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;
      drawStars(g, t);
      drawShootingStar(g, t);
    },
  };
}
