import type { Point, Rect } from '../../layout/geom.js';
import { gridCells } from '../../layout/grid.js';
import type { Viewport } from '../../layout/viewport.js';
import type { Scene, SceneAgent } from '../theme.js';
import { zoneOf, type DeepSeaZone } from '../deepsea/positions.js';

/** Where an agent lives in the reef: the same four zones as the deep sea (parked ones rest on the ledge). */
export type ReefZone = DeepSeaZone;
export { zoneOf };

/** One project's cell: its rectangle, the anemone on the ledge and the base jelly radius `r`. */
export interface ReefCell {
  name: string;
  x: number; y: number; w: number; h: number;
  /** Anemone base centre and width (the width of its spread, tentacles reach about 0.9 of it up). */
  ax: number; ay: number; aw: number;
  /** Base bell radius for this project's jellies. */
  r: number;
}

export interface ReefLayout {
  /** By project name, one per project in `scene.projects` (leaving agents keep their project's cell until it is dropped). */
  cells: Map<string, ReefCell>;
  /** Target point (bell centre) per live agent. Leaving agents get none: they fade where they are. */
  targets: Map<string, Point>;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// Jelly geometry in units of the jelly's own bell radius (what `drawJelly` draws, plus the drift of `index.ts`).
/** Tentacle tips below the bell centre (a pulsing waiting or working jelly). */
export const REACH = 2.55;
/** Bell top above the bell centre (squashed by the pulse). */
export const BELL_TOP = 0.95;
/** Bell radius of a waiting jelly relative to the project's base radius R. */
export const WAITING_SCALE = 1.15;
/** Bell radius of a resting jelly relative to R. */
export const RESTING_SCALE = 0.85;
/** Required clear space (in R) from the waiting tentacle tips to the top of the working bells. */
export const ROW_CLEARANCE = 0.3;
/** Zig-zag amplitude of a row of more than three jellies, in R. */
const ZIG = 0.5;
/** Vertical drift of a working / waiting jelly, in R. */
const DRIFT_WORKING = 0.25;
const DRIFT_WAITING = 0.17;
/** Space above a waiting centre kept inside the cell, in R. */
const TOP_ROOM = 1.3;
/** Space below a working centre kept free for its tentacles, drift and label above the anemone, in R. */
const LABEL_ROOM = 3.85;

/** The grid area: the view without a margin and without the HUD strip on top. */
export function reefArea(v: Viewport): Rect {
  const s = v.s;
  const x = Math.max(6, 6 * s);
  const top = 28 * s;
  return { x, y: top, w: v.w - 2 * x, h: v.h - top - 4 * s };
}

const zig = (n: number, r: number) => (n > 3 ? ZIG * r : 0);

/** Vertical distance needed between the waiting row centre and the working row centre (zig-zag and drift included). */
export function rowGapNeeded(r: number, nWaiting: number, nWorking: number): number {
  return zig(nWaiting, r) + zig(nWorking, r)
    + (WAITING_SCALE * REACH + DRIFT_WAITING + BELL_TOP + DRIFT_WORKING + ROW_CLEARANCE) * r;
}

/** Lowest working row centre: its tentacles and label end above the anemone, and above the resting jellies' top row. */
function workingMaxY(ay: number, aw: number, r: number, nWorking: number): number {
  const restTop = RESTING_SCALE * (1.4 + 0.9) + REACH + DRIFT_WORKING + ROW_CLEARANCE;   // in R, from the ledge up
  return ay - Math.max(aw * 0.9 + LABEL_ROOM * r, restTop * r) - zig(nWorking, r);
}

/** Highest waiting row centre: the bell stays inside the cell. */
function waitingMinY(top: number, r: number, nWaiting: number): number {
  return top + TOP_ROOM * r + zig(nWaiting, r);
}

interface Counts { waiting: number; working: number; live: number }

/**
 * Base bell radius for a cell: the mockup's `min(cw, ch)·0.075 / max(1, √(m / 2.5))`, then limited so that
 * a zig-zag row fits across the cell and, when a project has both waiting and working jellies, so that
 * the waiting tentacles clear the working bells (`rowGapNeeded`) between the top of the cell and the anemone.
 * Clamped to 4–20 s.
 */
export function reefRadius(rect: Rect, ay: number, aw: number, s: number, n: Counts): number {
  const byCount = (Math.min(rect.w, rect.h) * 0.075) / Math.max(1, Math.sqrt(n.live / 2.5));
  // adjacent bells in a row: at least 1.9 (2.2 for waiting) r apart, so that the zig-zag clears them
  const byRow = Math.min(
    (rect.w * 0.82) / (Math.max(1, n.working) * 1.9),
    (rect.w * 0.82) / (Math.max(1, n.waiting) * 1.9 * WAITING_SCALE),
  );
  let r = Math.min(byCount, byRow);
  if (n.waiting > 0 && n.working > 0) {
    const fits = (x: number) => workingMaxY(ay, aw, x, n.working) - waitingMinY(rect.y, x, n.waiting) >= rowGapNeeded(x, n.waiting, n.working);
    if (!fits(r)) {
      let lo = 0;
      let hi = r;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) lo = mid;
        else hi = mid;
      }
      r = lo;
    }
  }
  return clamp(r, 4 * s, 20 * s);
}

/**
 * Resting slots beside the anemone (offsets from its base centre). Rows of two columns per side fill the zone
 * between the ledge and `maxRows` rows up (the zone ends under the working row); any more resting agents spread
 * outwards along the ledge in further columns, never higher.
 */
function restSlot(i: number, c: { aw: number; r: number; w: number }, maxRows: number): Point {
  const rr = c.r * RESTING_SCALE;
  const side = i % 2 === 0 ? -1 : 1;
  const inner = 4 * maxRows;
  let col: number;
  let row: number;
  if (i < inner) {
    const k = Math.floor(i / 2);
    col = k % 2;
    row = Math.floor(k / 2);
  } else {
    col = 2 + Math.floor((i - inner) / 2);
    row = 0;
  }
  const limit = c.w / 2 - rr - 2;
  return {
    x: side * Math.min(limit, c.aw * 0.85 + c.r * (1 + col * 1.75)),
    y: -rr * 1.4 - (col % 2) * c.r * 0.45 - row * c.r * 1.9,
  };
}

/** `n` jellies in a row centred on `cx`; a small zig-zag in y when there are more than three. */
function rowPoints(out: Point[], n: number, cx: number, y: number, c: ReefCell): void {
  const span = Math.min(c.w * 0.82, n * c.r * 3.4);
  for (let j = 0; j < n; j++) {
    out.push({
      x: cx - span / 2 + (span * (j + 0.5)) / n,
      y: y + (n > 3 ? (j % 2 ? 1 : -1) * c.r * ZIG : 0),
    });
  }
}

/**
 * One cell per project from `gridCells`; in each an anemone at (cx, cy + 0.38 ch) with width
 * min(0.14 cw, 0.18 ch, 44 s). Waiting agents float near cy − 0.33 ch, working ones near cy − 0.10 ch (moved
 * apart when the radius needs more room, see `rowGapNeeded`), and idle and parked ones rest on the ledge beside the
 * anemone (idle first, parked outermost) under the working row. Order within a project is the order of
 * `scene.agents`, so it is stable.
 */
export function reefLayout(scene: Scene, v: Viewport): ReefLayout {
  const rects = gridCells(scene.projects.length, reefArea(v));
  const cells = new Map<string, ReefCell>();
  const targets = new Map<string, Point>();
  const byProject = new Map<string, SceneAgent[]>();
  for (const a of scene.agents) {
    if (a.leavingSince !== undefined) continue;
    const list = byProject.get(a.project);
    if (list) list.push(a);
    else byProject.set(a.project, [a]);
  }
  scene.projects.forEach((p, i) => {
    const rect = rects[i];
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    const members = byProject.get(p.name) ?? [];
    const waiting: SceneAgent[] = [];
    const working: SceneAgent[] = [];
    const idle: SceneAgent[] = [];
    const parked: SceneAgent[] = [];
    for (const a of members) {
      const z = zoneOf(a);
      (z === 'waiting' ? waiting : z === 'working' ? working : z === 'idle' ? idle : parked).push(a);
    }
    const aw = Math.min(rect.w * 0.14, rect.h * 0.18, 44 * v.s);
    const ay = cy + rect.h * 0.38;
    const nW = waiting.length;
    const nK = working.length;
    const cell: ReefCell = {
      name: p.name, x: rect.x, y: rect.y, w: rect.w, h: rect.h, ax: cx, ay, aw,
      r: reefRadius(rect, ay, aw, v.s, { waiting: nW, working: nK, live: members.length }),
    };
    cells.set(p.name, cell);
    const r = cell.r;

    // row heights: the plan's fractions, moved apart only as far as the radius needs
    let yw = cy - rect.h * 0.33;
    let yk = cy - rect.h * 0.1;
    if (nW > 0 && nK > 0) {
      let e = rowGapNeeded(r, nW, nK) - (yk - yw);
      if (e > 0) {
        const ywMin = waitingMinY(rect.y, r, nW);
        const up = Math.min(e / 2, Math.max(0, yw - ywMin));
        yw -= up;
        e -= up;
        const down = Math.min(e, Math.max(0, workingMaxY(ay, aw, r, nK) - yk));
        yk += down;
        e -= down;
        yw -= Math.min(e, Math.max(0, yw - ywMin));
      }
    }

    const pts: Point[] = [];
    rowPoints(pts, nW, cx, yw, cell);
    waiting.forEach((a, j) => targets.set(a.id, pts[j]));
    pts.length = 0;
    rowPoints(pts, nK, cx, yk, cell);
    working.forEach((a, j) => targets.set(a.id, pts[j]));

    // resting rows must stay under the working tentacles
    const rr = r * RESTING_SCALE;
    const restCentreMin = yk + zig(nK, r) + (REACH + DRIFT_WORKING + ROW_CLEARANCE) * r + BELL_TOP * rr;
    const firstRow = ay - rr * 1.4;
    const maxRows = Math.max(1, 1 + Math.floor((firstRow - restCentreMin) / (r * 1.9)));
    [...idle, ...parked].forEach((a, j) => {
      const o = restSlot(j, cell, maxRows);
      targets.set(a.id, { x: cell.ax + o.x, y: cell.ay + o.y });
    });
  });
  return { cells, targets };
}

/** Target point (bell centre) per live agent. Leaving agents get no target. */
export function reefTargets(scene: Scene, v: Viewport): Map<string, Point> {
  return reefLayout(scene, v).targets;
}
