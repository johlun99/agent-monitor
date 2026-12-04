import type { Point, Rect } from '../../layout/geom.js';
import type { Viewport } from '../../layout/viewport.js';
import { trackParked } from '../shared/look.js';
import { createTrail, type TrailHook } from '../shared/trail.js';
import { registerTheme } from '../store.js';
import type { Scene, SceneAgent, Theme, ThemeEnv } from '../theme.js';
import { createActivityLog, type ActivityLog } from './activityLog.js';
import { createCrt, type Crt } from './crt.js';
import { drawEmptyNotice, drawHud, drawOfflineVeil } from './hud.js';
import { easeLabel, labelBox, labelMetrics, type LabelMetrics } from './labels.js';
import { createLogPanel, type LogPanel } from './logpanel.js';
import {
  drawHub, drawRingGuides, networkSlots, nodeFontSize, nodeRadius, onNetwork, ringGeometry, terminalAreas,
  type Ring, type TerminalAreas,
} from './network.js';
import { drawBodies, drawLabels, drawLinks, newNode, updatePackets, type Node, type NodeFrame } from './nodes.js';
import { placeNodeLabels } from './placement.js';
import { createRain, type Rain } from './rain.js';
import { clamp01, lookOf, type NodeLook } from './style.js';
import { createUsagePanel, type UsagePanel } from './usagePanel.js';
import { TERMINAL_CURSOR } from './cursor.js';
import { BLOCK_TRAIL, drawBlockTrail } from './afterglow.js';

export { hudParts } from './hud.js';

/** How often labels are re-placed while nothing else changes (task texts change width). */
const LABEL_REFRESH_S = 0.5;
/** Draw order, back to front. */
const ORDER: Record<NodeLook, number> = { parked: 0, idle: 1, working: 2, waiting: 3 };
const RAIN_ALPHA = 0.5;
/** Seconds the usage panel takes to open or close (`U`). */
const USAGE_TOGGLE_S = 0.4;
const smoothstep = (x: number) => x * x * (3 - 2 * x);

export interface TerminalTheme extends Theme, TrailHook {
  /** Ids the theme currently keeps per-agent state for (for tests). */
  trackedIds(): string[];
  /** The eased usage panel share, 0 (hidden) .. 1 (shown) (for tests). */
  usageShare(): number;
  /** The current areas (for tests). */
  areas(): TerminalAreas;
}

const setRect = (r: Rect, x: number, y: number, w: number, h: number) => { r.x = x; r.y = y; r.w = w; r.h = h; return r; };

/**
 * Terminalen: a hacker control room in green phosphor with digital rain, scanlines, a vignette and a rare glitch.
 * Agents are nodes on one or two rings around a `localhost` hub; working ones have flowing links with packets,
 * waiting ones blink `AWAITING INPUT` in amber, idle ones are dim. Sub-agents are small branches. A live log of
 * tool calls runs beside the network (right in landscape, below in portrait) with the PARKED list at its foot.
 * Under the log, the usage panel (toggled with `U`, easing open and closed) shows the session and week limits, a
 * tokens-per-minute chart and who burns the most right now.
 */
export function createTerminalTheme(): TerminalTheme {
  let view: Viewport = { w: 1, h: 1, dpr: 1, orientation: 'landscape', s: 1 / 360 };
  let areas: TerminalAreas = terminalAreas(view);
  let ring: Ring = ringGeometry(view, 0);
  let rain: Rain | undefined;
  let crt: Crt | undefined;
  let log: ActivityLog = createActivityLog();
  let panel: LogPanel = createLogPanel();
  let usagePanel: UsagePanel = createUsagePanel();
  /** Linear progress of the `U` toggle (0..1) and its eased value; undefined until the first scene (no animation on load). */
  let usageT: number | undefined;
  let usageShare = 0;
  /** The usage panel's rect when fully open: its content is laid out against this and clipped to the current rect. */
  let usageFull: Rect | undefined = terminalAreas(view, 1).usage;
  const nodes = new Map<string, Node>();
  let slots = new Map<string, Point>();
  let slotKey = '';
  let labelKey = '';
  let viewDirty = true;
  let labelsDirty = true;
  let placedAt = -Infinity;
  let clockS = 0;
  let frame = 0;
  let metrics: LabelMetrics = labelMetrics(12);
  let nodeR = 4;
  const draw: SceneAgent[] = [];
  const dash = { link: [1, 1], hub: [1, 1] };
  const guide = { rx: 0, ry: 0, inner: 0, a: 0 };
  const avoid: Rect[] = [];
  const avoidPool: Rect[] = [];
  const box = { x: 0, y: 0, w: 0, h: 0 };
  const f: NodeFrame = {
    now: 0, t: 0, clockS: 0, hub: ring.center, hubR: 0, nodeR: 0, metrics, view, linkDash: dash.link,
  };

  /** New slots when agents join, leave or (un)park, or the view changes; new labels when any look changes. */
  function relayout(scene: Scene) {
    let key = '';
    let lkey = '';
    for (const a of scene.agents) {
      if (onNetwork(a)) key += `${a.id}|`;
      lkey += `${a.id}:${lookOf(a)}:${a.subagents.length}|`;
    }
    if (lkey !== labelKey) { labelKey = lkey; labelsDirty = true; }
    if (key === slotKey && !viewDirty) return;
    slotKey = key;
    slots = networkSlots(scene, view);
    metrics = labelMetrics(nodeFontSize(view, slots.size));
    nodeR = nodeRadius(metrics.fs, view);
    ring = ringGeometry(view, slots.size);
    viewDirty = false;
    labelsDirty = true;
  }

  /**
   * Waiting nodes and their labels (amber): the glitch keeps out of these. It is confined to the network area, so
   * the HUD and the log panel (WAIT rows, PARKED list) are never touched either. Built only while it glitches.
   */
  function avoidRects(scene: Scene): readonly Rect[] {
    avoid.length = 0;
    let i = 0;
    const next = () => (avoidPool[i++] ??= { x: 0, y: 0, w: 0, h: 0 });
    for (const a of scene.agents) {
      const nd = nodes.get(a.id);
      if (!nd || lookOf(a) !== 'waiting') continue;
      const e = nodeR * 4;
      avoid.push(setRect(next(), nd.x - e, nd.y - e, 2 * e, 2 * e));
      labelBox(nd, metrics, nd.x, nd.y, view.w, view.h, box);
      avoid.push(setRect(next(), box.x - 2, box.y - 2, box.w + 4, box.h + 4));
    }
    avoid.sort((p, q) => p.y - q.y);
    return avoid;
  }

  const trail = createTrail(BLOCK_TRAIL);

  return {
    id: 'terminal',
    name: 'Terminalen',
    cursor: TERMINAL_CURSOR,
    init(env: ThemeEnv) {
      rain = createRain(env);
      crt = createCrt(env);
      log = createActivityLog();
      panel = createLogPanel();
      usagePanel = createUsagePanel();
      usageT = undefined;
      usageShare = 0;
      areas = terminalAreas(view);
      nodes.clear();
      slotKey = '';
      labelKey = '';
      viewDirty = true;
      rain.resize(view);
      crt.resize(view, ring.center);
    },
    resize(v) {
      view = v;
      areas = terminalAreas(v, usageShare);
      usageFull = terminalAreas(v, 1).usage;
      ring = ringGeometry(v, slots.size);
      dash.link = [2.2 * v.s, 3.2 * v.s];
      dash.hub = [3 * v.s, 4 * v.s];
      rain?.resize(v);
      crt?.resize(v, ring.center);
      viewDirty = true;
      guide.rx = 0;   // snaps to the new ring in the next update
    },
    update(scene, dt) {
      trail.track(scene.pointer, scene.now, view.s);
      log.ingest(scene);
      relayout(scene);
      clockS += dt;
      frame++;
      const k = 1 - Math.exp(-2.2 * dt);
      const kp = 1 - Math.exp(-3 * dt);
      const kl = 1 - Math.exp(-5 * dt);
      for (const a of scene.agents) {
        const p = slots.get(a.id);
        let nd = nodes.get(a.id);
        if (!nd) {
          nd = newNode(a, p, ring.center, frame);
          nodes.set(a.id, nd);
          labelsDirty = true;
        }
        nd.seen = frame;
        trackParked(nd.park, a.parked, scene.now);
        const at = a.activity?.at;
        if (at !== undefined && at !== nd.lastAt) nd.toolT = clockS;
        nd.lastAt = at;
        if (p) {
          if (nd.presence < 0.02) { nd.x = p.x; nd.y = p.y; }   // (re)joining the network: fade in on the spot
          nd.x += (p.x - nd.x) * k;
          nd.y += (p.y - nd.y) * k;
          nd.presence += (1 - nd.presence) * kp;
        } else if (a.leavingSince === undefined) {
          nd.presence -= nd.presence * kp;                      // parked: leaves the network for the PARKED list
        }
        easeLabel(nd, kp, kl);
      }
      updatePackets(nodes, scene.agents, dt);
      for (const [id, nd] of nodes) if (nd.seen !== frame) nodes.delete(id);
      panel.update(scene, dt);
      usagePanel.update(scene);
      // the U toggle: the panel opens or closes over USAGE_TOGGLE_S; the first scene shows the saved state at once
      const target = scene.usagePanel ? 1 : 0;
      const prevT = usageT;
      if (usageT === undefined) usageT = target;
      else if (target > usageT) usageT = Math.min(1, usageT + dt / USAGE_TOGGLE_S);
      else if (target < usageT) usageT = Math.max(0, usageT - dt / USAGE_TOGGLE_S);
      if (usageT !== prevT) {
        usageShare = smoothstep(clamp01(usageT));
        areas = terminalAreas(view, usageShare);
      }
      // the ring guides follow the ring when it grows or shrinks
      if (guide.rx === 0) { guide.rx = ring.rx; guide.ry = ring.ry; }
      guide.rx += (ring.rx - guide.rx) * k;
      guide.ry += (ring.ry - guide.ry) * k;
      guide.inner += ((slots.size > 10 ? 1 : 0) - guide.inner) * k;
      guide.a += ((slots.size > 0 ? 1 : 0) - guide.a) * k;
      rain?.step(dt);
    },
    render(g, scene, t) {
      if (!rain || !crt) return;
      crt.drawBackground(g);
      rain.draw(g, RAIN_ALPHA);
      if (labelsDirty || t - placedAt > LABEL_REFRESH_S || t < placedAt) {
        placeNodeLabels(g, scene, slots, nodes, ring, metrics, nodeR, view, areas.net, areas.pad);
        placedAt = t;
        labelsDirty = false;
      }

      draw.length = 0;
      for (const a of scene.agents) {
        const nd = nodes.get(a.id);
        if (nd && nd.presence > 0.005) draw.push(a);
      }
      draw.sort((p, q) => ORDER[lookOf(p)] - ORDER[lookOf(q)]);
      f.now = scene.now;
      f.t = t;
      f.clockS = clockS;
      f.hub = ring.center;
      f.hubR = ring.hubR;
      f.nodeR = nodeR;
      f.metrics = metrics;
      f.view = view;
      f.linkDash = dash.link;

      drawLinks(g, draw, nodes, f);
      drawRingGuides(g, ring.center, guide.rx, guide.ry, guide.inner, guide.a, dash.hub);
      drawHub(g, ring.center, ring.hubR, t, dash.hub, metrics.fs * 0.8);
      drawBodies(g, draw, nodes, f);
      drawLabels(g, draw, nodes, f);

      panel.draw(g, areas.log, log.lines(), view, t);
      if (areas.usage) usagePanel.draw(g, areas.usage, scene.usage, view, scene.now, usageShare * usageShare, usageFull);
      drawBlockTrail(g, trail, scene.now, view.s);   // under the scanlines, like everything on the screen
      crt.drawOverlay(g);
      crt.drawGlitch(g, t, areas.net, () => avoidRects(scene));

      if (scene.offline) drawOfflineVeil(g, view);
      drawHud(g, scene, view, t);
      if (scene.agents.length === 0 && !scene.loading) drawEmptyNotice(g, view, ring.center.x, ring.center.y + ring.hubR * 3.2, t);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
    },
    dispose() {
      trail.clear();
      nodes.clear();
      slots.clear();
      rain = undefined;
      crt = undefined;
    },
    trackedIds: () => [...nodes.keys()],
    usageShare: () => usageShare,
    areas: () => areas,
    trailStats: () => ({ live: trail.live(), drawn: trail.drawn, cap: trail.cap }),
  };
}

registerTheme(createTerminalTheme);
