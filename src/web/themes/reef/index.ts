import type { Point, Rect } from '../../layout/geom.js';
import type { LabelRequest } from '../../layout/labels.js';
import type { Viewport } from '../../layout/viewport.js';
import { createSeaBackground, type SeaBackground } from '../deepsea/background.js';
import { drawEmptyNotice, drawOfflineVeil, drawSeaHud } from '../deepsea/hud.js';
import { drawJelly } from '../deepsea/jelly.js';
import {
  applySeaPlacement, drawSeaLabelBlend, easeSeaLabel, jellyObstacle, measureSeaLabel, newSeaLabel, SEA_FONT, seaFontSize,
  seaLabelAnchors, seaLabelBounds, seaLineHeights, type SeaLabel,
} from '../deepsea/labels.js';
import { fadeAlpha } from '../shared/fade.js';
import { drawOutlinedText, placeWithFallback, taskText } from '../shared/labels.js';
import { lookBlend, newParkMemo, trackParked, type LookBlend, type ParkMemo } from '../shared/look.js';
import { createTrail, type TrailHook } from '../shared/trail.js';
import { registerTheme } from '../store.js';
import type { Scene, SceneAgent, Theme, ThemeEnv } from '../theme.js';
import { ANEMONE_HEIGHT, drawAnemone, drawLedge } from './anemone.js';
import { reefLayout, zoneOf, type ReefCell, type ReefLayout, type ReefZone } from './positions.js';
import { REEF_CURSOR } from './cursor.js';
import { BUBBLE_TRAIL, drawBubbleTrail } from '../deepsea/bubbles.js';

/** The trail's bubble rings: pale aqua, like the cursor. */
const BUBBLE_RING = 'rgb(130,245,220)';

/** How often labels are re-placed while nothing else changes (task texts change width). */
const LABEL_REFRESH_S = 0.5;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Bell radius per zone, relative to the project's base radius. */
const ZONE_R: Record<ReefZone, number> = { waiting: 1.15, working: 1, idle: 0.85, parked: 0.8 };
/** How much a jelly drifts around its spot: working swims, waiting hovers, resting ones barely move. */
const ZONE_DRIFT: Record<ReefZone, number> = { waiting: 0.6, working: 1, idle: 0.2, parked: 0 };
/** Labels: waiting (fresh first, then parked) always visible with its question (`ALWAYS_VISIBLE_PRIORITY` = 100). */
const ZONE_PRIORITY: Record<ReefZone, number> = { waiting: 120, parked: 100, working: 50, idle: 30 };
/** Draw order, back to front. */
const ZONE_ORDER: Record<ReefZone, number> = { idle: 0, parked: 1, working: 2, waiting: 3 };
/** Thread strength per zone: faint for the resting ones. */
const THREAD_ALPHA: Record<ReefZone, number> = { waiting: 0.24, working: 0.2, idle: 0.09, parked: 0.08 };

function hashPhase(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 1000;   // 0..10
}

interface Body extends SeaLabel {
  x: number; y: number; r: number; phase: number;
  /** Drawn position this frame: x, y plus the drift. Labels hang from it. */
  dx: number; dy: number;
  /** Label font size, from the project's eased radius (`Reef.r`), so it eases with the jellies. */
  fs: number;
  /** Frame number of the last update that saw this agent. */
  seen: number;
  /** The parked flag over time, so the fresh waiting → parked flip cross-fades like a state change. */
  park: ParkMemo;
}

/** Per-project scenery state: the anemone and ledge ease to their cell. */
interface Reef {
  hue: number; phase: number;
  /** Anemone base, anemone width, cell width / height and base jelly radius (all eased). */
  x: number; y: number; w: number; cw: number; ch: number; r: number;
  /** 0..1, how lively the anemone is (eased). */
  act: number;
  /** The most visible member's fade. */
  alpha: number;
  seen: number;
}

/** The reef theme, plus test hooks. */
export interface ReefTheme extends Theme, TrailHook {
  /** Ids the theme currently keeps per-agent state for (for tests). */
  trackedIds(): string[];
  /** Project names the theme currently keeps scenery state for (for tests). */
  trackedProjects(): string[];
}

/**
 * Revet: the deep sea's world in the order of the constellation grid. Each project is an anemone on a rock ledge in
 * its own cell; its jellies float above it, tied to the anemone by thin threads: waiting ones rise to the top of the
 * column (amber, pulsing), working ones float in the middle and idle ones rest on the ledge beside the anemone
 * (parked ones dimmer, in amber, without a pulse). Sub-agents are small fish circling their jelly.
 */
export function createReefTheme(): ReefTheme {
  let view: Viewport = { w: 1, h: 1, dpr: 1, orientation: 'landscape', s: 1 / 360 };
  let bg: SeaBackground | undefined;
  const bodies = new Map<string, Body>();
  const reefs = new Map<string, Reef>();
  let layout: ReefLayout = { cells: new Map(), targets: new Map() };
  let layoutKey = '';
  let viewDirty = true;
  let placedAt = -Infinity;
  let labelsDirty = true;
  const draw: SceneAgent[] = [];
  const fade: LookBlend = { blend: 1, prevState: 'idle', prevParked: false };   // reused by lookBlend
  let frame = 0;

  function relayout(scene: Scene) {
    let key = '';
    for (const p of scene.projects) key += `${p.name}|`;
    for (const a of scene.agents) if (a.leavingSince === undefined) key += `${a.id}:${zoneOf(a)}|`;
    if (key === layoutKey && !viewDirty) return;
    layoutKey = key;
    layout = reefLayout(scene, view);
    viewDirty = false;
    labelsDirty = true;
  }

  const fontOf = (c: ReefCell) => seaFontSize(c.r, view.s);
  /** The label font of an agent: from its reef's eased radius (the target radius only before the reef exists). */
  const labelFontOf = (project: string, c: ReefCell) => seaFontSize(reefs.get(project)?.r ?? c.r, view.s);

  function placeAll(g: CanvasRenderingContext2D, scene: Scene) {
    const reqs: LabelRequest[] = [];
    const fixed: Rect[] = [];
    const alt = new Map<string, Point>();
    for (const c of layout.cells.values()) {
      // the anemone and the project's name are obstacles for every label
      const fs = fontOf(c);
      const ah = c.aw * ANEMONE_HEIGHT;
      fixed.push({ x: c.ax - c.aw * 0.75, y: c.ay - ah, w: c.aw * 1.5, h: ah });
      g.font = `600 ${fs * 0.95}px ${SEA_FONT}`;
      const nw = g.measureText(c.name).width + fs * 0.4;
      fixed.push({ x: c.ax - nw / 2, y: c.ay + c.aw * 0.3, w: nw, h: fs * 1.3 });
    }
    for (const a of scene.agents) {
      if (a.leavingSince !== undefined) continue;
      const b = bodies.get(a.id);
      const t = layout.targets.get(a.id);
      const c = layout.cells.get(a.project);
      if (!b || !t || !c) continue;
      const fs = labelFontOf(a.project, c);
      const { lineH, taskH } = seaLineHeights(fs);
      const zone = zoneOf(a);
      const r = c.r * ZONE_R[zone];
      fixed.push(jellyObstacle(t.x, t.y, r));
      const maxW = zone === 'waiting' ? clamp(c.w * 0.98, r * 4, fs * 24) : clamp(c.w * 0.5, r * 3.4, fs * 18);
      measureSeaLabel(g, b, a.name, taskText(a, scene.now), maxW, fs);
      const resting = zone === 'idle' || zone === 'parked';
      const { below, above } = seaLabelAnchors(t.x, t.y, r, b.w, lineH + taskH, resting ? 2 : 2.45);
      // Waiting: to the right of the pulsing rings, so the label never lands on the working row below.
      // Resting: above the bell, clear of the ledge face where the project name stands.
      const side = { x: t.x + r * 2.7 + b.w / 2, y: t.y - (lineH + taskH) / 2 };
      const anchor = zone === 'waiting' ? side : resting ? above : below;
      reqs.push({ id: a.id, anchor, w: b.w, h: lineH, taskH, priority: ZONE_PRIORITY[zone] });
      alt.set(a.id, resting || zone === 'waiting' ? below : above);
    }
    for (const p of placeWithFallback(reqs, alt, seaLabelBounds(view), fixed)) {
      const t = layout.targets.get(p.id)!;
      applySeaPlacement(bodies.get(p.id)!, p, t.x, t.y);
    }
  }

  const trail = createTrail(BUBBLE_TRAIL);

  return {
    id: 'reef',
    name: 'Revet',
    cursor: REEF_CURSOR,
    init(env: ThemeEnv) {
      bg = createSeaBackground(env);
      bg.resize(view);
      bodies.clear();
      reefs.clear();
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
      frame++;

      // scenery: one anemone and ledge per project, easing to its cell
      for (const p of scene.projects) {
        const c = layout.cells.get(p.name);
        if (!c) continue;
        let rf = reefs.get(p.name);
        if (!rf) {
          rf = { hue: p.hue, phase: hashPhase(p.name), x: c.ax, y: c.ay, w: c.aw, cw: c.w, ch: c.h, r: c.r, act: 0, alpha: 0, seen: frame };
          reefs.set(p.name, rf);
          labelsDirty = true;
        }
        rf.seen = frame;
        rf.hue = p.hue;
        rf.alpha = 0;
        rf.x += (c.ax - rf.x) * k;
        rf.y += (c.ay - rf.y) * k;
        rf.w += (c.aw - rf.w) * k;
        rf.cw += (c.w - rf.cw) * k;
        rf.ch += (c.h - rf.ch) * k;
        rf.r += (c.r - rf.r) * kr;
      }
      for (const [name, rf] of reefs) if (rf.seen !== frame) reefs.delete(name);

      const lively = new Set<string>();
      for (const a of scene.agents) {
        const rf = reefs.get(a.project);
        if (rf) {
          rf.alpha = Math.max(rf.alpha, fadeAlpha(a, scene.now));
          if (a.state === 'working' && a.leavingSince === undefined) lively.add(a.project);
        }
        const c = layout.cells.get(a.project);
        const tgt = layout.targets.get(a.id);
        let b = bodies.get(a.id);
        if (!b) {
          if (!c) continue;   // leaving before it was ever seen
          // new: appear at the tip of its anemone and rise into place while fading in
          const sx = rf ? rf.x : c.ax;
          const sy = (rf ? rf.y - rf.w * 0.5 : c.ay - c.aw * 0.5);
          b = {
            ...newSeaLabel(),
            x: sx, y: sy, dx: sx, dy: sy, r: c.r * ZONE_R[zoneOf(a)] * 0.6, phase: hashPhase(a.id),
            fs: fontOf(c), seen: frame, park: newParkMemo(a.parked),
          };
          bodies.set(a.id, b);
          labelsDirty = true;
        }
        b.seen = frame;
        trackParked(b.park, a.parked, scene.now);
        if (c && tgt) {
          b.x += (tgt.x - b.x) * k;
          b.y += (tgt.y - b.y) * k;
          b.r += (c.r * ZONE_R[zoneOf(a)] - b.r) * kr;
        }
        easeSeaLabel(b, kr, kl);
      }
      for (const [name, rf] of reefs) rf.act += ((lively.has(name) ? 1 : 0) - rf.act) * kl;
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
      const s = view.s;

      // ledges and anemones, back to front
      for (const rf of reefs.values()) {
        const fs = seaFontSize(rf.r, s);
        const half = Math.min(rf.cw * 0.46, rf.w + rf.r * 4.4);
        const thick = Math.max(rf.w * 0.4, Math.min(rf.ch * 0.12, fs * 3.4));
        drawLedge(g, rf.x, rf.y, half, thick, rf.hue, rf.alpha, rf.phase);
        drawAnemone(g, rf.x, rf.y, rf.w, { hue: rf.hue, t, active: rf.act, alpha: rf.alpha, phase: rf.phase });
      }

      draw.length = 0;
      for (const a of scene.agents) if (bodies.has(a.id)) draw.push(a);
      draw.sort((p, q) => ZONE_ORDER[zoneOf(p)] - ZONE_ORDER[zoneOf(q)]);

      // positions with the drift, once per frame (threads, jellies and labels all use them)
      for (const a of draw) {
        const b = bodies.get(a.id)!;
        const drift = ZONE_DRIFT[zoneOf(a)];
        b.dx = b.x + Math.sin(t * 0.3 * drift + b.phase * 2) * b.r * 0.4 * drift;
        b.dy = b.y + Math.sin(t * 0.45 * drift + b.phase) * b.r * 0.25 * drift;
      }

      // threads from each anemone to its jellies, thin and additive
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.lineWidth = Math.max(1, s * 0.35);
      for (const a of draw) {
        const rf = reefs.get(a.project);
        if (!rf) continue;
        const b = bodies.get(a.id)!;
        const zone = zoneOf(a);
        const ax = rf.x;
        const ay = rf.y - rf.w * ANEMONE_HEIGHT * 0.55;
        const ey = b.dy + b.r * (zone === 'idle' || zone === 'parked' ? 0.5 : 1.8);
        const sway = Math.sin(t * 0.5 + b.phase) * b.r * 0.4;
        g.globalAlpha = fadeAlpha(a, scene.now);
        g.strokeStyle = a.state === 'waiting'
          ? `hsla(38 100% 62% / ${THREAD_ALPHA[zone]})`
          : `hsla(${a.hue} 90% 65% / ${THREAD_ALPHA[zone]})`;
        g.beginPath();
        g.moveTo(ax, ay);
        g.quadraticCurveTo(ax + (b.dx - ax) * 0.2 + sway, ey + (ay - ey) * 0.6, b.dx, ey);
        g.stroke();
      }
      g.restore();

      for (const a of draw) {
        const b = bodies.get(a.id)!;
        const alpha = fadeAlpha(a, scene.now);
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

      // project names under the anemones, then the agent labels
      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      g.lineJoin = 'round';
      for (const [name, rf] of reefs) {
        if (rf.alpha <= 0.01) continue;
        const fs = seaFontSize(rf.r, s);
        g.globalAlpha = rf.alpha;
        g.font = `600 ${fs * 0.95}px ${SEA_FONT}`;
        g.lineWidth = Math.max(2, fs * 0.22);
        g.strokeStyle = 'rgba(1,6,16,0.75)';
        g.fillStyle = `hsla(${rf.hue} 70% 80% / 0.75)`;
        drawOutlinedText(g, name, rf.x, rf.y + rf.w * 0.3 + fs);
      }
      for (const a of draw) {
        const b = bodies.get(a.id)!;
        const rf = reefs.get(a.project);
        if (rf) b.fs = seaFontSize(rf.r, s);   // eases with the reef; never snaps when the project's radius changes
        const { blend, prevState, prevParked } = lookBlend(a, b.park, scene.now, fade);
        drawSeaLabelBlend(g, b, b.dx, b.dy, zoneOf(a), zoneOf({ state: prevState, parked: prevParked }), blend, fadeAlpha(a, scene.now), b.fs, view);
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
      reefs.clear();
      layout = { cells: new Map(), targets: new Map() };
      bg = undefined;
    },
    trackedIds: () => [...bodies.keys()],
    trailStats: () => ({ live: trail.live(), drawn: trail.drawn, cap: trail.cap }),
    trackedProjects: () => [...reefs.keys()],
  };
}

registerTheme(createReefTheme);
