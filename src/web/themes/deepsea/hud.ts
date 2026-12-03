// HUD, empty notice and offline veil for the sea themes (deep sea, reef).
import { AMBER } from '../../../shared/color.js';
import type { Viewport } from '../../layout/viewport.js';
import { drawOutlinedText } from '../shared/labels.js';
import type { Scene } from '../theme.js';
import { SEA_FONT } from './labels.js';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export type HudKind = 'working' | 'waiting' | 'parked' | 'idle';

/** HUD text parts in order: `N jobbar · N väntar på dig · N parkerade · N klara`; zero counts left out, except jobbar. */
export function hudParts(c: Scene['counts']): { text: string; kind: HudKind }[] {
  const out: { text: string; kind: HudKind }[] = [{ text: `${c.working} jobbar`, kind: 'working' }];
  if (c.waiting) out.push({ text: `${c.waiting} väntar på dig`, kind: 'waiting' });
  if (c.parked) out.push({ text: `${c.parked} parkerade`, kind: 'parked' });
  if (c.idle) out.push({ text: `${c.idle} klara`, kind: 'idle' });
  return out;
}

const HUD_COLOR: Record<HudKind, string> = {
  working: 'rgba(235,242,255,0.88)', waiting: AMBER, parked: 'hsla(38 60% 62% / 0.6)', idle: 'rgba(200,212,235,0.55)',
};

/** The HUD top-left (each part in its state colour) and, when offline, a small "offline" top-right. */
export function drawSeaHud(g: CanvasRenderingContext2D, scene: Scene, v: Viewport): void {
  const s = v.s;
  const fs = clamp(6 * s, 13, 26);
  g.globalAlpha = 1;
  g.font = `600 ${fs}px ${SEA_FONT}`;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(2, fs * 0.2);
  g.strokeStyle = 'rgba(1,6,16,0.7)';
  let x = 12 * s;
  const y = 12 * s + fs;
  hudParts(scene.counts).forEach((p, i) => {
    const text = i === 0 ? p.text : ` · ${p.text}`;
    g.fillStyle = HUD_COLOR[p.kind];
    drawOutlinedText(g, text, x, y);
    x += g.measureText(text).width;
  });
  if (scene.offline) {
    g.textAlign = 'right';
    g.fillStyle = 'rgba(255,150,140,0.85)';
    drawOutlinedText(g, 'offline', v.w - 12 * s, y);
  }
}

/** Darkens the whole scene while offline (draw before the HUD). */
export function drawOfflineVeil(g: CanvasRenderingContext2D, v: Viewport): void {
  g.globalAlpha = 1;
  g.fillStyle = 'rgba(1,4,10,0.55)';
  g.fillRect(0, 0, v.w, v.h);
}

/** The discreet "Inga agenter igång" in the middle of the view. */
export function drawEmptyNotice(g: CanvasRenderingContext2D, v: Viewport): void {
  g.globalAlpha = 1;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `${clamp(7 * v.s, 15, 30)}px ${SEA_FONT}`;
  g.fillStyle = 'rgba(190,215,245,0.5)';
  g.fillText('Inga agenter igång', v.w / 2, v.h * 0.45);
}
