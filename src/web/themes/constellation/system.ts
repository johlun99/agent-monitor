// Solar systems: one per project in a grid cell. Geometry (sun, orbits, far orbit) and drawing of the sun.
import { gridCells } from '../../layout/grid.js';
import type { Point, Rect } from '../../layout/geom.js';
import type { Viewport } from '../../layout/viewport.js';
import type { GlowCache } from './glow.js';

/** Orbits are ellipses `r × r·tilt`: the systems are seen from slightly above. */
export const SYSTEM_TILT = 0.45;
const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export interface SystemGeometry {
  sun: Point;
  sunR: number;
  /** One orbit radius per orbiting member, strictly growing, innermost first. */
  orbits: number[];
  tilt: number;
  /** The far orbit at the edge of the cell, where parked planets rest. Larger than every orbit. */
  farOrbit: number;
  /** The outermost possible orbit (the room the orbiting members share). */
  rmax: number;
  /** The outermost orbit actually used (the far orbit's half when there are none). */
  outer: number;
  /** Planet radius for this cell. */
  planetR: number;
}

/** Clearance of the innermost orbit from the sun's edge at its closest point, in planet radii. */
const INNER_CLEAR = 1.35;
/** The innermost orbit takes at most this share of rmax, leaving room for the others. */
const INNER_SHARE = 0.5;

/** The area the project grid spans: the view below the HUD, minus a margin. */
export function systemArea(v: Viewport): Rect {
  const pad = 6 * v.s;
  const top = 24 * v.s;
  return { x: pad, y: top, w: v.w - 2 * pad, h: v.h - top - pad };
}

/**
 * The solar system for a cell with `members` orbiting planets (parked ones are not counted: they rest on the
 * far orbit). Every orbit ellipse and the far orbit lie inside the cell. The sun sits a little below the cell
 * centre, so the project name above the orbits has room.
 */
export function systemGeometry(cell: Rect, members: number, s: number): SystemGeometry {
  const tilt = SYSTEM_TILT;
  const cw = cell.w;
  const ch = cell.h;
  const rmax = Math.min(cw * 0.42, (ch * 0.36) / tilt);
  const farOrbit = Math.min(cw * 0.475, (ch * 0.44) / tilt);
  const dy = Math.max(0, Math.min(ch * 0.04, ch / 2 - farOrbit * tilt));
  const small = Math.min(cw, ch);
  let sunR = Math.min(clamp(small * 0.045, 3 * s, 12 * s), rmax * 0.2);
  let planetR = clamp(small * 0.036, 2.6 * s, 6 * s);
  // The innermost orbit passes closest to the sun at its top and bottom (r0·tilt from the sun centre). Keep a
  // planet there clear of the sun: the largest drawn planet is a waiting one in front (1.1 × 1.12 planetR).
  // When that does not fit in INNER_SHARE of rmax, sun and planets shrink together.
  const need = sunR + INNER_CLEAR * planetR;
  const room = rmax * INNER_SHARE * tilt;
  if (need > room) {
    sunR *= room / need;
    planetR *= room / need;
  }
  const r0 = (sunR + INNER_CLEAR * planetR) / tilt;
  const orbits: number[] = [];
  for (let k = 0; k < members; k++) orbits.push(members === 1 ? (r0 + rmax) / 2 : r0 + ((rmax - r0) * k) / (members - 1));
  return {
    sun: { x: cell.x + cw / 2, y: cell.y + ch / 2 + dy },
    sunR, orbits, tilt, farOrbit, rmax, outer: members > 0 ? orbits[members - 1] : farOrbit * 0.5,
    planetR,
  };
}

/**
 * Orbits are flat, so a system fills a cell best when the cell is wider than tall: `gridCells` runs on the area
 * stretched by this factor in height (it aims for square cells there), and the cells are squeezed back.
 */
const CELL_ASPECT = 1.4;

/** One cell per project: `gridCells` over the system area, preferring cells about CELL_ASPECT times wider than tall. */
export function systemCells(count: number, v: Viewport): Rect[] {
  const a = systemArea(v);
  return gridCells(count, { x: 0, y: 0, w: a.w, h: a.h * CELL_ASPECT })
    .map((c) => ({ x: a.x + c.x, y: a.y + c.y / CELL_ASPECT, w: c.w, h: c.h / CELL_ASPECT }));
}

/** Geometry per project name, one grid cell each in the given order. `members` = orbiting planets. */
export function constellationLayout(projects: { name: string; members: number }[], v: Viewport): Map<string, SystemGeometry> {
  const out = new Map<string, SystemGeometry>();
  const cells = systemCells(projects.length, v);
  projects.forEach((p, i) => out.set(p.name, systemGeometry(cells[i], p.members, v.s)));
  return out;
}

/**
 * A glowing sun at (x, y) with radius r in the project hue: a wide faint halo that lights its system, a
 * corona and a white-hot core. `energy` (0..1) is how busy the system is: an all-idle system burns lower.
 */
export function drawSun(
  g: CanvasRenderingContext2D, glows: GlowCache, x: number, y: number, r: number, hue: number, energy: number, alpha: number, t: number, phase: number,
): void {
  if (alpha <= 0.01) return;
  const breathe = 1 + 0.05 * Math.sin(t * 0.9 + phase) + 0.025 * Math.sin(t * 2.3 + phase * 3);
  g.save();
  g.globalCompositeOperation = 'lighter';
  g.translate(x, y);
  // halo
  g.globalAlpha = alpha * (0.35 + 0.35 * energy);
  g.fillStyle = glows.get(g, 'halo', hue);
  g.save();
  g.scale(r * 9, r * 9);
  g.beginPath();
  g.arc(0, 0, 1, 0, TAU);
  g.fill();
  g.restore();
  // corona
  g.globalAlpha = alpha * (0.55 + 0.45 * energy);
  g.fillStyle = glows.get(g, 'corona', hue);
  g.save();
  const cr = r * 3.2 * breathe;
  g.scale(cr, cr);
  g.beginPath();
  g.arc(0, 0, 1, 0, TAU);
  g.fill();
  g.restore();
  // two soft spikes turning slowly: the corona squeezed into thin ellipses
  g.globalAlpha = alpha * (0.3 + 0.35 * energy);
  g.rotate(t * 0.04 + phase);
  for (let i = 0; i < 2; i++) {
    g.save();
    g.rotate((i * Math.PI) / 2);
    g.scale(r * (5.5 + 0.8 * Math.sin(t * 0.6 + i + phase)), r * 0.16);
    g.beginPath();
    g.arc(0, 0, 1, 0, TAU);
    g.fill();
    g.restore();
  }
  g.restore();
  // core
  g.globalAlpha = alpha;
  g.fillStyle = glows.get(g, 'core', hue);
  g.save();
  g.translate(x, y);
  g.scale(r, r);
  g.beginPath();
  g.arc(0, 0, 1, 0, TAU);
  g.fill();
  g.restore();
}

/** Draws the orbit ellipses of a system as one faint path, plus the far orbit dashed when `far` > 0. */
export function drawOrbits(
  g: CanvasRenderingContext2D, x: number, y: number, radii: Float32Array, n: number, far: number, alpha: number, s: number,
): void {
  if (alpha <= 0.01) return;
  g.globalAlpha = alpha;
  g.lineWidth = Math.max(1, 0.35 * s);
  g.strokeStyle = 'rgba(170,185,255,0.11)';
  g.beginPath();
  for (let i = 0; i < n; i++) {
    const r = radii[i];
    if (r <= 0) continue;
    g.moveTo(x + r, y);
    g.ellipse(x, y, r, r * SYSTEM_TILT, 0, 0, TAU);
  }
  g.stroke();
  if (far > 0) {
    g.strokeStyle = 'rgba(170,185,255,0.07)';
    g.setLineDash([2 * s, 4 * s]);
    g.beginPath();
    g.ellipse(x, y, far, far * SYSTEM_TILT, 0, 0, TAU);
    g.stroke();
    g.setLineDash([]);
  }
  g.globalAlpha = 1;
}
