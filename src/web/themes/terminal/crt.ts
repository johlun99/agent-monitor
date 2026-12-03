import type { Rect } from '../../layout/geom.js';
import type { Viewport } from '../../layout/viewport.js';
import type { Layer, ThemeEnv } from '../theme.js';
import { rnd } from './style.js';

/** The glitch can start at most once per period... */
export const GLITCH_PERIOD_S = 6;
/** ...and lasts at most this long. */
export const GLITCH_MAX_S = 0.14;
/** Share of the periods that actually glitch, so it stays rare. */
const GLITCH_CHANCE = 0.5;
const LAYER_SCALE = 0.5;

export interface Glitch { active: boolean; y: number; h: number; dx: number }
const OFF: Glitch = { active: false, y: 0, h: 0, dx: 0 };
const cur: Glitch = { active: false, y: 0, h: 0, dx: 0 };

/**
 * The glitch at time t (s) in a region `viewH` tall: in about half of the 6 s periods, a thin horizontal band
 * (`y` from the region's top and `h`, in CSS px) is shifted sideways by `dx` for 50–130 ms at the start of the
 * period. Pure function of t.
 * Returns a shared object: read it before the next call.
 */
export function glitchAt(t: number, viewH: number): Glitch {
  const k = Math.floor(t / GLITCH_PERIOD_S);
  if (rnd(k, 20) >= GLITCH_CHANCE) return OFF;
  const into = t - k * GLITCH_PERIOD_S;
  const dur = 0.05 + rnd(k, 21) * 0.08;
  if (into >= dur) return OFF;
  cur.active = true;
  cur.h = viewH * (0.004 + rnd(k, 23) * 0.008);
  cur.y = rnd(k, 22) * (viewH - cur.h);
  cur.dx = (rnd(k, 24) < 0.5 ? -1 : 1) * viewH * (0.003 + rnd(k, 25) * 0.004) * (1 - into / dur);
  return cur;
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const band: Rect = { x: 0, y: 0, w: 0, h: 0 };

export interface Crt {
  resize(v: Viewport, hub: { x: number; y: number }): void;
  /** The dark phosphor backdrop with a faint glow around the hub. */
  drawBackground(g: CanvasRenderingContext2D): void;
  /** Scanlines and vignette over everything. */
  drawOverlay(g: CanvasRenderingContext2D): void;
  /**
   * The rare glitch: shifts a thin band of the finished frame sideways, only inside `region` (the network: never
   * the HUD or the log panel with its WAIT rows and PARKED list). A band that would cross any of `avoid` (waiting
   * nodes and their labels) is moved past it; if no clear spot is found the glitch is skipped, so amber is never
   * garbled. `avoid` is only read while a glitch is active.
   */
  drawGlitch(g: CanvasRenderingContext2D, t: number, region: Rect, avoid: () => readonly Rect[]): void;
}

/**
 * The CRT look. `base` (half resolution, painted on resize) holds the backdrop, `vignette` (half resolution) the
 * darkened edges, and a tiny `scan` layer the scanline pattern (one dark line every 3 CSS px).
 */
export function createCrt(env: ThemeEnv): Crt {
  const base: Layer = env.createLayer(1, 1);
  const vignette: Layer = env.createLayer(1, 1);
  const scan: Layer = env.createLayer(1, 3);
  let v: Viewport = { w: 1, h: 1, dpr: 1, orientation: 'landscape', s: 1 / 360 };
  let pattern: CanvasPattern | null = null;

  function paint(hub: { x: number; y: number }) {
    const { w, h } = v;
    const c = base.ctx;
    c.setTransform(LAYER_SCALE, 0, 0, LAYER_SCALE, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#010503';
    c.fillRect(0, 0, w, h);
    const glow = c.createRadialGradient(hub.x, hub.y, 0, hub.x, hub.y, Math.max(w, h) * 0.55);
    glow.addColorStop(0, 'rgba(30,120,70,0.22)');
    glow.addColorStop(0.4, 'rgba(15,70,40,0.1)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = glow;
    c.fillRect(0, 0, w, h);

    const vc = vignette.ctx;
    vc.setTransform(LAYER_SCALE, 0, 0, LAYER_SCALE, 0, 0);
    vc.clearRect(0, 0, w, h);
    const vg = vc.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.32, w / 2, h / 2, Math.hypot(w, h) * 0.6);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(0.7, 'rgba(0,0,0,0.25)');
    vg.addColorStop(1, 'rgba(0,0,0,0.6)');
    vc.fillStyle = vg;
    vc.fillRect(0, 0, w, h);

    const sc = scan.ctx;
    sc.setTransform(1, 0, 0, 1, 0, 0);
    sc.clearRect(0, 0, 1, 3);
    sc.fillStyle = 'rgba(0,0,0,0.22)';
    sc.fillRect(0, 2, 1, 1);
    pattern = null;
  }

  return {
    resize(next, hub) {
      v = next;
      base.resize(Math.max(1, Math.ceil(v.w * LAYER_SCALE)), Math.max(1, Math.ceil(v.h * LAYER_SCALE)));
      vignette.resize(Math.max(1, Math.ceil(v.w * LAYER_SCALE)), Math.max(1, Math.ceil(v.h * LAYER_SCALE)));
      paint(hub);
    },
    drawBackground(g) {
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      g.drawImage(base.canvas, 0, 0, v.w, v.h);
    },
    drawOverlay(g) {
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      pattern ??= g.createPattern(scan.canvas, 'repeat');
      if (pattern) {
        g.fillStyle = pattern;
        g.fillRect(0, 0, v.w, v.h);
      }
      g.drawImage(vignette.canvas, 0, 0, v.w, v.h);
    },
    drawGlitch(g, t, region, avoid) {
      const gl = glitchAt(t, region.h);
      if (!gl.active) return;
      const rects = avoid();
      band.x = region.x;
      band.w = region.w;
      band.h = gl.h;
      band.y = region.y + gl.y;
      // move the band below whatever protected rect it hits, a few times at most; else skip this glitch
      for (let tries = 0; ; tries++) {
        const hit = rects.find((r) => overlaps(r, band));
        if (!hit) break;
        band.y = hit.y + hit.h + 2;
        if (tries === 5 || band.y + band.h > region.y + region.h) return;
      }
      const d = v.dpr;
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.beginPath();
      g.rect(band.x * d, band.y * d, band.w * d, band.h * d);
      g.clip();
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      g.drawImage(g.canvas, band.x * d, band.y * d, band.w * d, band.h * d, (band.x + gl.dx) * d, band.y * d, band.w * d, band.h * d);
      g.fillStyle = 'rgba(120,255,170,0.06)';
      g.fillRect(band.x * d, band.y * d, band.w * d, band.h * d);
      g.restore();
    },
  };
}
