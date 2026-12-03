import type { Viewport } from '../../layout/viewport.js';
import type { Layer, ThemeEnv } from '../theme.js';
import { clamp, MONO, rnd } from './style.js';

/** Katakana, hex digits and a few code symbols, as in the mockup. */
const GLYPHS = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモ0123456789ABCDEF<>/{}[]=+*';
/** The rain layer runs at this fraction of the CSS size. */
const LAYER_SCALE = 0.5;
/** A trail fades to 5 % in this many seconds. */
const TRAIL_S = 1.8;

export interface Rain {
  resize(v: Viewport): void;
  /** Advances the rain by dt seconds (draws the new heads into the layer and fades the trails). */
  step(dt: number): void;
  /** Draws the rain layer over the view, in CSS px. */
  draw(g: CanvasRenderingContext2D, alpha: number): void;
}

/**
 * Digital rain in an offscreen layer at half resolution. Each column has one falling head; the trail behind it is
 * not redrawn but left to fade in the layer (`destination-out` every step), so a step draws only the heads that
 * moved into a new cell, about one glyph per column. Columns restart above the top after a random gap, so the
 * rain stays sparse and calm. Deterministic (no Math.random).
 */
export function createRain(env: ThemeEnv): Rain {
  const layer: Layer = env.createLayer(1, 1);
  let v: Viewport = { w: 1, h: 1, dpr: 1, orientation: 'landscape', s: 1 / 360 };
  let cell = 16;
  let colW = 18;
  let cols = 0;
  let rows = 0;
  let font = '';
  let head = new Float32Array(0);     // head row (float), negative while waiting above the top
  let speed = new Float32Array(0);    // rows per second
  let drawn = new Int32Array(0);      // last row drawn for the head
  let seed = new Int32Array(0);
  let cycle = new Int32Array(0);      // restarts so far, varies the next gap and speed
  let fresh = true;

  const glyph = (c: number, r: number) => GLYPHS[(seed[c] + r * 7 + cycle[c] * 13) % GLYPHS.length];

  function restart(c: number, initial: boolean) {
    cycle[c]++;
    const k = c * 31 + cycle[c];
    head[c] = initial ? -rnd(k, 1) * rows * 1.4 + rows * 0.5 * rnd(k, 4) : -(2 + rnd(k, 1) * rows * 0.9);
    speed[c] = 3 + rnd(k, 2) * 7;
    drawn[c] = Math.floor(head[c]);
    seed[c] = Math.floor(rnd(k, 3) * 997);
  }

  return {
    resize(next) {
      v = next;
      layer.resize(Math.max(1, Math.ceil(v.w * LAYER_SCALE)), Math.max(1, Math.ceil(v.h * LAYER_SCALE)));
      cell = clamp(5.2 * v.s, 11, 22);
      colW = cell * 1.2;
      cols = Math.ceil(v.w / colW);
      rows = Math.ceil(v.h / cell);
      font = `${cell}px ${MONO}`;
      head = new Float32Array(cols);
      speed = new Float32Array(cols);
      drawn = new Int32Array(cols);
      seed = new Int32Array(cols);
      cycle = new Int32Array(cols);
      for (let c = 0; c < cols; c++) restart(c, true);
      fresh = true;
    },
    step(dtIn) {
      if (cols === 0) return;
      const dt = clamp(dtIn, 0, 0.1);
      const c2 = layer.ctx;
      c2.setTransform(LAYER_SCALE, 0, 0, LAYER_SCALE, 0, 0);
      c2.globalAlpha = 1;
      if (fresh) {
        c2.clearRect(0, 0, v.w, v.h);
        fresh = false;
      }
      // fade the trails: alpha falls to 5 % over TRAIL_S
      c2.globalCompositeOperation = 'destination-out';
      c2.fillStyle = `rgba(0,0,0,${1 - Math.pow(0.05, dt / TRAIL_S)})`;
      c2.fillRect(0, 0, v.w, v.h);
      c2.globalCompositeOperation = 'source-over';
      c2.font = font;
      c2.textAlign = 'center';
      c2.textBaseline = 'top';
      for (let c = 0; c < cols; c++) {
        head[c] += speed[c] * dt;
        const r = Math.floor(head[c]);
        if (r === drawn[c]) continue;
        const x = (c + 0.5) * colW;
        // the old head turns green, the new cells are drawn bright
        if (drawn[c] >= 0 && drawn[c] < rows) {
          c2.clearRect(x - colW / 2, drawn[c] * cell, colW, cell);
          c2.fillStyle = 'rgba(60,255,130,0.85)';
          c2.fillText(glyph(c, drawn[c]), x, drawn[c] * cell);
        }
        for (let k = Math.max(0, drawn[c] + 1); k <= r && k < rows; k++) {
          c2.fillStyle = k === r ? 'rgba(215,255,228,0.95)' : 'rgba(60,255,130,0.85)';
          c2.fillText(glyph(c, k), x, k * cell);
        }
        drawn[c] = r;
        if (r > rows + 4) restart(c, false);
      }
    },
    draw(g, alpha) {
      g.globalAlpha = alpha;
      g.drawImage(layer.canvas, 0, 0, v.w, v.h);
      g.globalAlpha = 1;
    },
  };
}
