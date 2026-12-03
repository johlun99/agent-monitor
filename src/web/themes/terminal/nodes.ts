// Per-node state and the drawing passes over all nodes (links, markers with branches, labels).
import type { Point } from '../../layout/geom.js';
import type { Viewport } from '../../layout/viewport.js';
import { fadeAlpha } from '../shared/fade.js';
import type { SceneAgent } from '../theme.js';
import { drawLeader, drawNodeLabel, newNodeLabel, type LabelMetrics, type LabelStyle, type NodeLabel } from './labels.js';
import { drawBranches, drawLink, drawMarker, type LinkStyle } from './network.js';
import { clamp01, hashPhase, lookOf } from './style.js';

const STATE_BLEND_MS = 900;
const FLASH_MS = 700;

export interface Node extends NodeLabel {
  x: number; y: number;
  /** 0..1, eased: on the network (1) or not (parked, 0). */
  presence: number;
  phase: number;
  seen: number;
  /** `activity.at` last seen, and the theme clock (s) of the latest tool call. */
  lastAt: number | undefined; toolT: number;
}

export function newNode(a: SceneAgent, at: Point | undefined, fallback: Point, frame: number): Node {
  return {
    ...newNodeLabel(), x: at?.x ?? fallback.x, y: at?.y ?? fallback.y, presence: at ? 1 : 0,
    phase: hashPhase(a.id), seen: frame, lastAt: a.activity?.at, toolT: -Infinity,
  };
}

/** What the drawing passes need besides the nodes. */
export interface NodeFrame {
  now: number; t: number; clockS: number;
  hub: Point; hubR: number; nodeR: number; metrics: LabelMetrics; view: Viewport; linkDash: number[];
}

/** 0..1 since the latest state change (1 when settled), for cross-fading the previous look. */
const blendOf = (a: SceneAgent, now: number) =>
  a.prevState !== undefined ? clamp01((now - a.stateChangedAt) / STATE_BLEND_MS) : 1;

// reused for every node, so the passes allocate nothing per node
const link: LinkStyle = { look: 'idle', hue: 0, alpha: 0, t: 0, phase: 0, sinceTool: Infinity };
const label: LabelStyle = { look: 'idle', hue: 0, alpha: 0, t: 0, flash: 0, nx: 0, ny: 0, nodeR: 0, viewW: 0, viewH: 0 };

/** Links and packets (additive), with the previous look cross-fading out after a state change. */
export function drawLinks(g: CanvasRenderingContext2D, draw: readonly SceneAgent[], nodes: Map<string, Node>, f: NodeFrame): void {
  g.globalCompositeOperation = 'lighter';
  for (const a of draw) {
    const nd = nodes.get(a.id)!;
    const alpha = fadeAlpha(a, f.now) * nd.presence;
    const blend = blendOf(a, f.now);
    link.hue = a.hue;
    link.t = f.t;
    link.phase = nd.phase;
    link.sinceTool = f.clockS - nd.toolT;
    if (blend < 1 && a.prevState) {
      link.look = lookOf({ state: a.prevState, parked: false });
      link.alpha = alpha * (1 - blend);
      drawLink(g, f.hub, f.hubR, nd.x, nd.y, f.nodeR, link, f.linkDash, f.view.s);
    }
    link.look = lookOf(a);
    link.alpha = alpha * blend;
    drawLink(g, f.hub, f.hubR, nd.x, nd.y, f.nodeR, link, f.linkDash, f.view.s);
  }
  g.globalCompositeOperation = 'source-over';
}

/** Sub-agent branches and node markers. */
export function drawBodies(g: CanvasRenderingContext2D, draw: readonly SceneAgent[], nodes: Map<string, Node>, f: NodeFrame): void {
  for (const a of draw) {
    const nd = nodes.get(a.id)!;
    const alpha = fadeAlpha(a, f.now) * nd.presence;
    const look = lookOf(a);
    const blend = blendOf(a, f.now);
    drawBranches(g, nd.x, nd.y, f.nodeR, Math.atan2(nd.y - f.hub.y, nd.x - f.hub.x), a.subagents, look, a.hue, alpha, f.t);
    if (blend < 1 && a.prevState) {
      drawMarker(g, nd.x, nd.y, f.nodeR, lookOf({ state: a.prevState, parked: false }), a.hue, alpha * (1 - blend), f.t, nd.phase, Infinity);
    }
    drawMarker(g, nd.x, nd.y, f.nodeR, look, a.hue, alpha * blend, f.t, nd.phase, f.clockS - nd.toolT);
  }
}

/** Labels hanging from each node's eased position: all leader lines first, so no line crosses a box. */
export function drawLabels(g: CanvasRenderingContext2D, draw: readonly SceneAgent[], nodes: Map<string, Node>, f: NodeFrame): void {
  for (let pass = 0; pass < 2; pass++) {
    for (const a of draw) {
      const nd = nodes.get(a.id)!;
      label.look = lookOf(a);
      label.hue = a.hue;
      label.alpha = fadeAlpha(a, f.now) * nd.presence;
      label.t = f.t;
      label.flash = a.prevState !== undefined ? clamp01(1 - (f.now - a.stateChangedAt) / FLASH_MS) : 0;
      label.nx = nd.x;
      label.ny = nd.y;
      label.nodeR = f.nodeR;
      label.viewW = f.view.w;
      label.viewH = f.view.h;
      if (pass === 0) drawLeader(g, nd, f.metrics, nd.x, nd.y, label);
      else drawNodeLabel(g, nd, f.metrics, nd.x, nd.y, label);
    }
  }
}
