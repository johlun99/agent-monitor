// HUD, empty notice and offline veil in terminal style.
import type { Viewport } from '../../layout/viewport.js';
import type { Scene } from '../theme.js';
import { awaitingBlink } from './labels.js';
import { hudFontSize, terminalAreas } from './network.js';
import { clock, MONO, phosphor, phosphorDim } from './style.js';

export type HudKind = 'working' | 'waiting' | 'parked' | 'idle';

/** `[N RUNNING] [N AWAITING INPUT] [N PARKED] [N IDLE]`, always all four. */
export function hudParts(c: Scene['counts']): { text: string; kind: HudKind; n: number }[] {
  return [
    { text: `[${c.working} RUNNING]`, kind: 'working', n: c.working },
    { text: `[${c.waiting} AWAITING INPUT]`, kind: 'waiting', n: c.waiting },
    { text: `[${c.parked} PARKED]`, kind: 'parked', n: c.parked },
    { text: `[${c.idle} IDLE]`, kind: 'idle', n: c.idle },
  ];
}

/** Colour of a HUD part; amber only while someone is actually waiting, a zero count is dim. */
function partColor(kind: HudKind, n: number, t: number): string {
  if (n === 0) return phosphorDim(0.4);
  switch (kind) {
    case 'waiting': return `hsla(38 100% 62% / ${awaitingBlink(t)})`;
    case 'parked': return 'hsla(38 55% 55% / 0.7)';
    case 'idle': return phosphorDim(0.7);
    default: return phosphor(0.95);
  }
}

let clockSec = -1;
let clockText = '';

/** The HUD band: counts on the left, `offline` and a clock on the right, a thin rule below. */
export function drawHud(g: CanvasRenderingContext2D, scene: Scene, v: Viewport, t: number): void {
  const fs = hudFontSize(v);
  const { hudH, pad } = terminalAreas(v);
  const y = hudH * 0.52;
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.font = `600 ${fs}px ${MONO}`;
  let x = pad;
  g.shadowBlur = fs * 0.5;   // phosphor glow; four short texts, so cheap
  for (const p of hudParts(scene.counts)) {
    g.fillStyle = partColor(p.kind, p.n, t);
    g.shadowColor = p.n === 0 ? 'rgba(0,0,0,0)' : g.fillStyle;
    g.fillText(p.text, x, y);
    x += g.measureText(p.text).width + fs * 0.9;
  }
  g.shadowBlur = 0;
  g.shadowColor = 'rgba(0,0,0,0)';
  g.textAlign = 'right';
  const sec = Math.floor(scene.now / 1000);
  if (sec !== clockSec) { clockSec = sec; clockText = clock(scene.now); }
  g.fillStyle = phosphorDim(0.55);
  g.fillText(clockText, v.w - pad, y);
  if (scene.offline) {
    const cw = g.measureText(clockText).width;
    g.fillStyle = 'rgba(255,120,110,0.9)';
    g.fillText('offline', v.w - pad - cw - fs * 1.2, y);
  }
  g.fillStyle = phosphor(0.18);
  g.fillRect(pad, hudH - 1, v.w - 2 * pad, 1);
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
}

/** Darkens the whole scene while offline (draw before the HUD). */
export function drawOfflineVeil(g: CanvasRenderingContext2D, v: Viewport): void {
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = 'rgba(0,3,1,0.55)';
  g.fillRect(0, 0, v.w, v.h);
}

/** "Inga agenter igång" under the hub, with a blinking block cursor. */
export function drawEmptyNotice(g: CanvasRenderingContext2D, v: Viewport, x: number, y: number, t: number): void {
  const fs = hudFontSize(v);
  g.globalAlpha = 1;
  g.font = `${fs}px ${MONO}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = phosphor(0.55);
  const text = 'Inga agenter igång';
  g.fillText(text, x, y);
  if (Math.sin(t * 3.4) > 0) g.fillRect(x + g.measureText(text).width / 2 + fs * 0.4, y - fs * 0.45, fs * 0.55, fs * 0.9);
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
}
