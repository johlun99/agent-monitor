import type { Viewport } from '../../layout/viewport.js';
import type { Layer, ThemeEnv } from '../theme.js';

export interface SeaBackground {
  resize(v: Viewport): void;
  /** Draws the whole sea (water, light rays, marine snow, floor) over the view, in CSS px. */
  render(g: CanvasRenderingContext2D, t: number): void;
}

/** Offscreen layers run at this fraction of the CSS size (a quarter of the pixels on a 2× screen and less). */
const LAYER_SCALE = 0.5;
const TAU = Math.PI * 2;

/** Deterministic pseudo random in [0,1) for index i and channel c, so the sea looks the same on every load. */
function rnd(i: number, c: number): number {
  const v = Math.sin(i * 127.1 + c * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

/** Height of the floor above the bottom edge at x (CSS px), in units of s. */
function floorHeight(x: number, s: number, far: boolean): number {
  const u = x / s;
  return far
    ? 34 + Math.sin(u * 0.011 + 1.3) * 12 + Math.sin(u * 0.027 + 0.4) * 6 + Math.sin(u * 0.061) * 2.5
    : 15 + Math.sin(u * 0.02) * 6 + Math.sin(u * 0.053 + 2) * 4 + Math.sin(u * 0.13 + 1) * 1.2;
}

/**
 * The deep sea backdrop shared by the deep sea and reef themes.
 * - `base` layer (half resolution, painted on resize only): the water gradient, light from the surface,
 *   a hazy far ridge and a vignette.
 * - `fx` layer (half resolution, every frame): the base, swaying light rays (additive) and drifting marine snow
 *   with three depths. Positions are a pure function of `t`, so nothing is stepped or allocated per frame.
 * - On the main context: the near floor silhouette and a few kelp strands at the sides, drawn sharp.
 */
export function createSeaBackground(env: ThemeEnv): SeaBackground {
  const base: Layer = env.createLayer(1, 1);
  const fx: Layer = env.createLayer(1, 1);
  let v: Viewport = { w: 1, h: 1, dpr: 1, orientation: 'landscape', s: 1 / 360 };
  let rays = 0;
  let snowN = 0;
  let floorPts = new Float32Array(0);
  let rayFill: CanvasGradient | undefined;
  // per particle: x, y, radius (in s), speed (fraction of height per second), depth 0..1
  let snow = new Float32Array(0);

  function paintBase() {
    const { w, h, s } = v;
    const c = base.ctx;
    c.setTransform(LAYER_SCALE, 0, 0, LAYER_SCALE, 0, 0);
    const water = c.createLinearGradient(0, 0, 0, h);
    water.addColorStop(0, '#0d4166');
    water.addColorStop(0.3, '#082641');
    water.addColorStop(0.65, '#04122a');
    water.addColorStop(1, '#02050d');
    c.fillStyle = water;
    c.fillRect(0, 0, w, h);
    // light from the surface
    const sun = c.createRadialGradient(w * 0.45, -h * 0.15, 0, w * 0.45, -h * 0.15, Math.max(w, h) * 0.75);
    sun.addColorStop(0, 'rgba(120,210,255,0.28)');
    sun.addColorStop(0.5, 'rgba(70,160,230,0.07)');
    sun.addColorStop(1, 'rgba(40,120,200,0)');
    c.fillStyle = sun;
    c.fillRect(0, 0, w, h);
    // far ridge, hazy
    c.fillStyle = '#05142a';
    c.beginPath();
    c.moveTo(0, h);
    for (let x = 0; x <= w + 8 * s; x += 8 * s) c.lineTo(x, h - floorHeight(x, s, true) * s);
    c.lineTo(w, h);
    c.closePath();
    c.fill();
    // vignette
    const vig = c.createRadialGradient(w / 2, h * 0.45, Math.min(w, h) * 0.35, w / 2, h * 0.45, Math.hypot(w, h) * 0.62);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,2,8,0.55)');
    c.fillStyle = vig;
    c.fillRect(0, 0, w, h);
  }

  function paintFx(t: number) {
    const { w, h, s } = v;
    const c = fx.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'copy';
    c.drawImage(base.canvas, 0, 0);
    c.setTransform(LAYER_SCALE, 0, 0, LAYER_SCALE, 0, 0);

    // light rays: slanted quads from the surface, swaying slowly and breathing in brightness
    c.globalCompositeOperation = 'lighter';
    if (rayFill) c.fillStyle = rayFill;
    for (let i = 0; i < rays; i++) {
      const x = (w * (i + 0.2 + rnd(i, 1) * 0.6)) / rays + Math.sin(t * (0.1 + rnd(i, 2) * 0.1) + i * 1.7) * 26 * s;
      const top = (14 + rnd(i, 3) * 34) * s;
      const spread = (70 + rnd(i, 4) * 90) * s;
      const lean = (40 + rnd(i, 5) * 60) * s;
      c.globalAlpha = 0.45 + 0.4 * rnd(i, 6) + 0.25 * Math.sin(t * (0.23 + rnd(i, 7) * 0.2) + i);
      c.beginPath();
      c.moveTo(x - top / 2, 0);
      c.lineTo(x + top / 2, 0);
      c.lineTo(x + lean + spread / 2, h);
      c.lineTo(x + lean - spread / 2, h);
      c.closePath();
      c.fill();
    }

    // marine snow, batched per depth bucket into one path each
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = 'rgb(190,225,255)';
    for (let bucket = 0; bucket < 3; bucket++) {
      c.globalAlpha = 0.16 + bucket * 0.16;
      c.beginPath();
      for (let i = 0; i < snowN; i++) {
        const o = i * 5;
        const z = snow[o + 4];
        if (Math.min(2, Math.floor(z * 3)) !== bucket) continue;
        const y = ((snow[o + 1] + snow[o + 3] * t) % 1) * h;
        const x = (snow[o] + Math.sin(t * 0.5 + z * 9 + i) * 0.006) * w;
        const r = snow[o + 2] * s;
        c.moveTo(x + r, y);
        c.arc(x, y, r, 0, TAU);
      }
      c.fill();
    }
    c.globalAlpha = 1;
  }

  function drawFloor(g: CanvasRenderingContext2D, t: number) {
    const { w, h, s } = v;
    // kelp at the sides, swaying slowly; behind the floor so they grow out of it
    g.strokeStyle = '#010710';
    g.lineCap = 'round';
    const kelp = v.orientation === 'portrait' ? 4 : 6;
    for (let i = 0; i < kelp; i++) {
      const left = i % 2 === 0;
      const x0 = left ? (4 + rnd(i, 8) * 16) * s : w - (4 + rnd(i, 8) * 16) * s;
      const len = h * (0.14 + rnd(i, 9) * 0.2);
      g.lineWidth = (2.2 + rnd(i, 10) * 2) * s;
      g.beginPath();
      g.moveTo(x0, h);
      for (let j = 1; j <= 10; j++) {
        const f = j / 10;
        g.lineTo(x0 + Math.sin(t * 0.4 + i * 2 + f * 3) * f * 10 * s, h - f * len);
      }
      g.stroke();
    }
    g.fillStyle = '#01040a';
    g.beginPath();
    g.moveTo(0, h);
    for (let i = 0; i < floorPts.length; i += 2) g.lineTo(floorPts[i], floorPts[i + 1]);
    g.lineTo(w, h);
    g.closePath();
    g.fill();
  }

  return {
    resize(next) {
      v = next;
      const lw = Math.max(1, Math.ceil(v.w * LAYER_SCALE));
      const lh = Math.max(1, Math.ceil(v.h * LAYER_SCALE));
      base.resize(lw, lh);
      fx.resize(lw, lh);
      const s = v.s;
      rays = Math.max(3, Math.round(v.w / s / 95));
      // light fades out towards the floor; shared by all rays, so no gradients are made per frame
      rayFill = fx.ctx.createLinearGradient(0, 0, 0, v.h);
      rayFill.addColorStop(0, 'rgba(130,210,255,0.13)');
      rayFill.addColorStop(0.5, 'rgba(110,190,255,0.05)');
      rayFill.addColorStop(1, 'rgba(110,190,255,0)');
      snowN = Math.round(140 * Math.min(2.5, (v.w * v.h) / (s * s) / (640 * 360)));
      snow = new Float32Array(snowN * 5);
      for (let i = 0; i < snowN; i++) {
        const z = rnd(i, 15);
        snow.set([rnd(i, 11), rnd(i, 12), 0.3 + z * z * 1.3, 0.004 + z * 0.014, z], i * 5);
      }
      const step = Math.max(4, 6 * s);
      const n = Math.ceil(v.w / step) + 1;
      floorPts = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        const x = Math.min(v.w, i * step);
        floorPts[i * 2] = x;
        floorPts[i * 2 + 1] = v.h - floorHeight(x, s, false) * s;
      }
      paintBase();
    },
    render(g, t) {
      paintFx(t);
      g.drawImage(fx.canvas, 0, 0, v.w, v.h);
      drawFloor(g, t);
    },
  };
}
