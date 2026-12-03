import type { BandCell } from '../../layout/bands.js';
import type { Point, Rect } from '../../layout/geom.js';
import type { LabelRequest } from '../../layout/labels.js';
import type { Viewport } from '../../layout/viewport.js';
import { fadeAlpha } from '../shared/fade.js';
import { placeWithFallback, taskText } from '../shared/labels.js';
import { lookBlend, newParkMemo, trackParked, type LookBlend, type ParkMemo } from '../shared/look.js';
import { createTrail, type TrailHook } from '../shared/trail.js';
import { registerTheme } from '../store.js';
import type { Scene, SceneAgent, Theme, ThemeEnv } from '../theme.js';
import { createSeaBackground, type SeaBackground } from './background.js';
import { drawEmptyNotice, drawOfflineVeil, drawSeaHud } from './hud.js';
import { drawJelly } from './jelly.js';
import {
  applySeaPlacement, drawSeaLabelBlend, easeSeaLabel, jellyObstacle, measureSeaLabel, newSeaLabel, seaFontSize,
  seaLabelAnchors, seaLabelBounds, seaLineHeights, type SeaLabel,
} from './labels.js';
import { deepSeaLayout, zoneOf, type DeepSeaZone } from './positions.js';
import { DEEPSEA_CURSOR } from './cursor.js';
import { BUBBLE_TRAIL, drawBubbleTrail } from './bubbles.js';

/** The trail's bubble rings: pale cyan, like the cursor. */
const BUBBLE_RING = 'rgb(150,225,255)';

export { hudParts } from './hud.js';

/** How often labels are re-placed while nothing else changes (task texts change width). */
const LABEL_REFRESH_S = 0.5;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Bell radius per zone, relative to the base radius. */
const ZONE_R: Record<DeepSeaZone, number> = { waiting: 1.15, working: 1, idle: 0.85, parked: 0.8 };
/** How much a jelly drifts around its spot: working swims, waiting hovers, idle drifts slowly, parked rests. */
const ZONE_DRIFT: Record<DeepSeaZone, number> = { waiting: 0.6, working: 1, idle: 0.3, parked: 0 };
/** Labels: waiting (fresh first, then parked) always visible with its question (`ALWAYS_VISIBLE_PRIORITY` = 100). */
const ZONE_PRIORITY: Record<DeepSeaZone, number> = { waiting: 120, parked: 100, working: 50, idle: 30 };
/** Draw order, back to front (parked lie in front of the idle ones' tentacles). */
const ZONE_ORDER: Record<DeepSeaZone, number> = { idle: 0, parked: 1, working: 2, waiting: 3 };

function hashPhase(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 1000;   // 0..10
}

interface Body extends SeaLabel {
  x: number; y: number; r: number; phase: number;
  /** Drawn position this frame: x, y plus the drift. Labels hang from it. */
  dx: number; dy: number;
  /** Frame number of the last update that saw this agent. */
  seen: number;
  /** The parked flag over time, so the fresh waiting → parked flip cross-fades like a state change. */
  park: ParkMemo;
}

/** The deep sea theme, plus a test hook. */
export interface DeepSeaTheme extends Theme, TrailHook {
  /** Ids the theme currently keeps per-agent state for (for tests). */
  trackedIds(): string[];
}

/**
 * Djuphavet: glowing jellyfish in a deep sea. Fresh waiting agents float in the top band in pulsing amber with
 * rings, working ones swim in the middle band in their project colour, idle ones drift dimly near the bottom
 * and parked ones rest on the sea floor in dim amber. Sub-agents are small fish circling their jelly.
 */
export function createDeepSeaTheme(): DeepSeaTheme {
  let view: Viewport = { w: 1, h: 1, dpr: 1, orientation: 'landscape', s: 1 / 360 };
  let bg: SeaBackground | undefined;
  const bodies = new Map<string, Body>();
  let cells = new Map<string, BandCell>();
  let layoutKey = '';
  let viewDirty = true;
  let baseR = 0;     // eased
  let targetR = 0;
  let placedAt = -Infinity;
  let labelsDirty = true;
  const draw: SceneAgent[] = [];
  const fade: LookBlend = { blend: 1, prevState: 'idle', prevParked: false };   // reused by lookBlend
  let frame = 0;

  /**
   * Base bell radius from the number of agents (as in the mockup), limited so that in the working band a row of
   * bell + tentacles + label fits its cell and in the waiting band the label still clears the working band.
   * The shallow idle and parked bands only limit the width: their jellies are smaller and sit on the floor.
   */
  function radiusFor(scene: Scene): number {
    const s = view.s;
    let r = Infinity;
    let live = 0;
    for (const a of scene.agents) {
      if (a.leavingSince !== undefined) continue;
      live++;
      const c = cells.get(a.id);
      if (!c) continue;
      const zone = zoneOf(a);
      if (zone === 'working') r = Math.min(r, c.cellH / 4.4);
      else if (zone === 'waiting') r = Math.min(r, c.cellH / 3.6);
      if (zone !== 'parked') r = Math.min(r, c.cellW / 3.4);
    }
    r = Math.min(r, Math.sqrt((view.w * view.h * 0.45) / Math.max(1, live)) * 0.19);
    return clamp(r, 5 * s, 21 * s);
  }

  function relayout(scene: Scene) {
    let key = '';
    for (const a of scene.agents) if (a.leavingSince === undefined) key += `${a.id}:${zoneOf(a)}|`;
    if (key === layoutKey && !viewDirty) return;
    layoutKey = key;
    cells = deepSeaLayout(scene, view);
    targetR = radiusFor(scene);
    if (viewDirty || baseR === 0) baseR = targetR;
    viewDirty = false;
    labelsDirty = true;
  }

  function placeAll(g: CanvasRenderingContext2D, scene: Scene) {
    const fs = seaFontSize(baseR, view.s);
    const { lineH, taskH } = seaLineHeights(fs);
    const reqs: LabelRequest[] = [];
    const fixed: Rect[] = [];
    const alt = new Map<string, Point>();
    for (const a of scene.agents) {
      if (a.leavingSince !== undefined) continue;
      const b = bodies.get(a.id);
      const c = cells.get(a.id);
      if (!b || !c) continue;
      const zone = zoneOf(a);
      const r = baseR * ZONE_R[zone];
      fixed.push(jellyObstacle(c.x, c.y, r));
      const maxW = zone === 'waiting' ? clamp(c.cellW * 0.98, r * 4, fs * 24) : clamp(c.cellW * 0.94, r * 3.4, fs * 18);
      measureSeaLabel(g, b, a.name, taskText(a, scene.now), maxW, fs);
      // The preferred spot: under the tentacles for waiting and working; above the bell for idle, so their labels
      // stay clear of the floor; beside the jelly for parked ones resting on the floor. Idle tentacles are shorter.
      const { below, above, beside } = seaLabelAnchors(c.x, c.y, r, b.w, lineH + taskH, zone === 'idle' ? 2 : 2.45);
      const anchor = zone === 'parked' ? beside : zone === 'idle' ? above : below;
      reqs.push({ id: a.id, anchor, w: b.w, h: lineH, taskH, priority: ZONE_PRIORITY[zone] });
      // a second chance on the other side when the preferred side is crowded (names are always shown)
      if (zone === 'idle') alt.set(a.id, below);
      else if (zone === 'parked') alt.set(a.id, above);
    }
    for (const p of placeWithFallback(reqs, alt, seaLabelBounds(view), fixed)) {
      const c = cells.get(p.id)!;
      applySeaPlacement(bodies.get(p.id)!, p, c.x, c.y);
    }
  }

  const trail = createTrail(BUBBLE_TRAIL);

  return {
    id: 'deepsea',
    name: 'Djuphavet',
    cursor: DEEPSEA_CURSOR,
    init(env: ThemeEnv) {
      bg = createSeaBackground(env);
      bg.resize(view);
      bodies.clear();
      layoutKey = '';
      viewDirty = true;
    },
    resize(v) {
      view = v;
      bg?.resize(v);
      viewDirty = true;
    },
    update(scene, dt) {
      trail.track(scene.pointer, scene.now, view.s);
      relayout(scene);
      const k = 1 - Math.exp(-1.6 * dt);
      const kr = 1 - Math.exp(-3 * dt);
      const kl = 1 - Math.exp(-5 * dt);
      baseR += (targetR - baseR) * kr;
      frame++;
      for (const a of scene.agents) {
        const c = cells.get(a.id);
        let b = bodies.get(a.id);
        if (!b) {
          if (!c) continue;   // leaving before it was ever seen
          // new: appear a little below its spot and rise into place while fading in
          b = {
            ...newSeaLabel(),
            x: c.x, y: c.y + baseR * 0.6, dx: c.x, dy: c.y + baseR * 0.6, r: baseR * ZONE_R[zoneOf(a)], phase: hashPhase(a.id),
            seen: frame, park: newParkMemo(a.parked),
          };
          bodies.set(a.id, b);
          labelsDirty = true;
        }
        b.seen = frame;
        trackParked(b.park, a.parked, scene.now);
        if (c) {
          b.x += (c.x - b.x) * k;
          b.y += (c.y - b.y) * k;
          b.r += (baseR * ZONE_R[zoneOf(a)] - b.r) * kr;
        }
        easeSeaLabel(b, kr, kl);
      }
      for (const [id, b] of bodies) if (b.seen !== frame) bodies.delete(id);
    },
    render(g, scene, t) {
      if (!bg) return;
      bg.render(g, t);
      if (labelsDirty || t - placedAt > LABEL_REFRESH_S || t < placedAt) {
        placeAll(g, scene);
        placedAt = t;
        labelsDirty = false;
      }

      draw.length = 0;
      for (const a of scene.agents) if (bodies.has(a.id)) draw.push(a);
      draw.sort((p, q) => ZONE_ORDER[zoneOf(p)] - ZONE_ORDER[zoneOf(q)]);

      for (const a of draw) {
        const b = bodies.get(a.id)!;
        const drift = ZONE_DRIFT[zoneOf(a)];
        const alpha = fadeAlpha(a, scene.now);
        b.dx = b.x + Math.sin(t * 0.3 * drift + b.phase * 2) * b.r * 0.4 * drift;
        b.dy = b.y + Math.sin(t * 0.45 * drift + b.phase) * b.r * 0.25 * drift;
        const subs = a.subagents.reduce((n, sa) => n + (sa.active ? 1 : 0), 0);
        const { blend, prevState, prevParked } = lookBlend(a, b.park, scene.now, fade);
        if (blend < 1) {
          // cross-fade from the previous look so a state change or the parked flip never snaps
          drawJelly(g, b.dx, b.dy, b.r, {
            hue: a.hue, state: prevState, parked: prevParked, subagents: 0, phase: b.phase, t, alpha: alpha * (1 - blend),
          });
        }
        drawJelly(g, b.dx, b.dy, b.r, { hue: a.hue, state: a.state, parked: a.parked, subagents: subs, phase: b.phase, t, alpha: alpha * blend });
      }
      const fs = seaFontSize(baseR, view.s);
      for (const a of draw) {
        const b = bodies.get(a.id)!;
        const { blend, prevState, prevParked } = lookBlend(a, b.park, scene.now, fade);
        drawSeaLabelBlend(g, b, b.dx, b.dy, zoneOf(a), zoneOf({ state: prevState, parked: prevParked }), blend, fadeAlpha(a, scene.now), fs, view);
      }
      g.globalAlpha = 1;

      drawBubbleTrail(g, trail, scene.now, view.s, BUBBLE_RING);
      if (scene.offline) drawOfflineVeil(g, view);
      drawSeaHud(g, scene, view);
      if (scene.agents.length === 0 && !scene.loading) drawEmptyNotice(g, view);
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
      g.globalAlpha = 1;
    },
    dispose() {
      trail.clear();
      bodies.clear();
      cells.clear();
      bg = undefined;
    },
    trackedIds: () => [...bodies.keys()],
    trailStats: () => ({ live: trail.live(), drawn: trail.drawn, cap: trail.cap }),
  };
}

registerTheme(createDeepSeaTheme);
