// Labels for planets (via placeLabels, with suns, planets and project names as obstacles) and project names.
import type { Point } from '../../layout/geom.js';
import type { LabelRequest } from '../../layout/labels.js';
import type { Viewport } from '../../layout/viewport.js';
import { applySeaPlacement, measureSeaLabel, seaLabelBounds, seaLineHeights } from '../deepsea/labels.js';
import { placeWithFallback, taskText } from '../shared/labels.js';
import type { Scene } from '../theme.js';
import type { PlanetLook } from './glow.js';
import { SPACE_FONT } from './hud.js';
import { lookOf, type Planet, type Sys } from './state.js';
import { SYSTEM_TILT } from './system.js';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Labels: waiting always visible with its question; parked last so they never crowd anything out. */
const PRIORITY: Record<PlanetLook, number> = { waiting: 100, working: 50, idle: 30, parked: 20 };
/** How far below (and above) the planet centre a label starts, in planet radii (waiting has rings). */
const CLEAR: Record<PlanetLook, number> = { working: 1.5, waiting: 1.9, idle: 1.3, parked: 1.3 };

/** Label font size from the smallest planet radius: 0.95 r, at least max(12, 3.6 s), at most 5.6 s. */
export function starFontSize(planetR: number, s: number): number {
  return clamp(planetR * 0.95, Math.max(12, 3.6 * s), 5.6 * s);
}

/** Letter spacing of the project name, in px. */
export function nameLetterSpacing(nfs: number): number {
  return nfs * 0.12;
}

/** Project name font size. */
export function nameFontSize(fs: number): number {
  return fs * 0.92;
}

/** Baseline of a system's project name: above the outermost used orbit, inside the far orbit's top. */
export function nameBaseline(sys: Sys, nfs: number): number {
  const above = sys.outer * SYSTEM_TILT + sys.planetR * 2.2;
  return sys.y - Math.min(above, sys.far * SYSTEM_TILT - nfs * 0.2);
}

/** A forced box over a body at (x, y) with radius r, so labels avoid it. Its id starts with `#`. */
function obstacle(id: string, x: number, y: number, r: number): LabelRequest {
  return { id, anchor: { x, y: y - r }, w: r * 2, h: r * 2, taskH: 0, priority: 1000 };
}

/**
 * Places every live planet's label under its planet (above when crowded), avoiding suns, planets and project
 * names. Offsets are stored relative to the planet's position now, so labels ride along with their planets
 * until the next placement.
 */
export function placeStarLabels(
  g: CanvasRenderingContext2D, scene: Scene, planets: Map<string, Planet>, systems: Map<string, Sys>, fs: number, v: Viewport,
): void {
  const { lineH, taskH } = seaLineHeights(fs);
  const nfs = nameFontSize(fs);
  const reqs: LabelRequest[] = [];
  const alt = new Map<string, Point>();
  g.font = `600 ${nfs}px ${SPACE_FONT}`;
  for (const sys of systems.values()) {
    if (sys.alpha <= 0.01) continue;
    reqs.push(obstacle(`#sun:${sys.name}`, sys.x, sys.y, sys.sunR * 1.6));
    // drawn letter-spaced: every character gets the spacing after it
    const w = g.measureText(sys.name).width + nameLetterSpacing(nfs) * sys.name.length + nfs * 0.6;
    reqs.push({ id: `#name:${sys.name}`, anchor: { x: sys.x, y: nameBaseline(sys, nfs) - nfs }, w, h: nfs * 1.35, taskH: 0, priority: 1000 });
  }
  for (const a of scene.agents) {
    const p = planets.get(a.id);
    if (!p || a.leavingSince !== undefined) continue;
    reqs.push(obstacle(`#${a.id}`, p.x, p.y, p.r * 1.25));
  }
  for (const a of scene.agents) {
    const p = planets.get(a.id);
    const sys = systems.get(a.project);
    if (!p || !sys || a.leavingSince !== undefined) continue;
    const look = lookOf(a);
    const maxW = look === 'waiting' ? fs * 22 : clamp(sys.rmax * 0.95, fs * 7, fs * 15);
    measureSeaLabel(g, p, a.name, taskText(a, scene.now), maxW, fs);
    const gap = p.r * CLEAR[look];
    reqs.push({ id: a.id, anchor: { x: p.x, y: p.y + gap }, w: p.w, h: lineH, taskH, priority: PRIORITY[look] });
    alt.set(a.id, { x: p.x, y: p.y - gap - lineH - taskH });
  }
  for (const pl of placeWithFallback(reqs, alt, seaLabelBounds(v))) {
    if (pl.id.startsWith('#')) continue;
    const p = planets.get(pl.id)!;
    applySeaPlacement(p, pl, p.x, p.y);
  }
}

/** The project name above a system, in a pale tint of its hue. */
export function drawProjectName(g: CanvasRenderingContext2D, sys: Sys, fs: number): void {
  if (sys.alpha <= 0.01) return;
  const nfs = nameFontSize(fs);
  g.globalAlpha = sys.alpha * (0.5 + 0.3 * sys.energy);
  g.font = `600 ${nfs}px ${SPACE_FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.letterSpacing = `${nameLetterSpacing(nfs).toFixed(1)}px`;
  g.fillStyle = sys.nameColor;
  g.fillText(sys.name, sys.x, nameBaseline(sys, nfs));
  g.letterSpacing = '0px';
  g.globalAlpha = 1;
}
