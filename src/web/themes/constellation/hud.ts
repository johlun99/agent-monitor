// HUD, empty notice and offline veil for the constellation.
import { AMBER } from '../../../shared/color.js';
import type { Viewport } from '../../layout/viewport.js';
import { hudParts, type HudKind } from '../deepsea/hud.js';
import { drawOutlinedText } from '../shared/labels.js';
import type { Scene } from '../theme.js';

export { hudParts };

export const SPACE_FONT = '-apple-system, system-ui, sans-serif';
const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const TEXT: Record<HudKind, string> = {
  working: 'rgba(232,238,255,0.9)', waiting: AMBER, parked: 'hsla(38 55% 62% / 0.65)', idle: 'rgba(190,198,220,0.6)',
};
/** A small planet before each count, in the look of that state. */
const DOT: Record<HudKind, string> = {
  working: 'rgb(190,205,255)', waiting: AMBER, parked: 'hsl(38 45% 45%)', idle: 'rgb(130,136,150)',
};

/** The HUD top-left (`● N jobbar  ● N väntar på dig …`) and, when offline, a small "offline" top-right. */
export function drawSpaceHud(g: CanvasRenderingContext2D, scene: Scene, v: Viewport): void {
  const s = v.s;
  const fs = clamp(5.6 * s, 13, 24);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.font = `600 ${fs}px ${SPACE_FONT}`;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(2, fs * 0.2);
  g.strokeStyle = 'rgba(2,2,10,0.75)';
  let x = 12 * s;
  const y = 12 * s + fs;
  const dotR = fs * 0.26;
  for (const p of hudParts(scene.counts)) {
    g.fillStyle = DOT[p.kind];
    g.beginPath();
    g.arc(x + dotR, y - fs * 0.34, dotR, 0, TAU);
    g.fill();
    x += dotR * 2 + fs * 0.35;
    g.fillStyle = TEXT[p.kind];
    drawOutlinedText(g, p.text, x, y);
    x += g.measureText(p.text).width + fs * 1.1;
  }
  if (scene.offline) {
    g.textAlign = 'right';
    g.fillStyle = 'rgba(255,150,140,0.85)';
    drawOutlinedText(g, 'offline', v.w - 12 * s, y);
  }
}

/** Darkens the whole scene while offline (draw before the HUD). */
export function drawOfflineVeil(g: CanvasRenderingContext2D, v: Viewport): void {
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = 'rgba(1,1,6,0.58)';
  g.fillRect(0, 0, v.w, v.h);
}

/** The discreet "Inga agenter igång" in the middle of the view. */
export function drawEmptyNotice(g: CanvasRenderingContext2D, v: Viewport): void {
  g.globalAlpha = 1;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `${clamp(7 * v.s, 15, 30)}px ${SPACE_FONT}`;
  g.fillStyle = 'rgba(200,205,240,0.5)';
  g.fillText('Inga agenter igång', v.w / 2, v.h * 0.48);
}
