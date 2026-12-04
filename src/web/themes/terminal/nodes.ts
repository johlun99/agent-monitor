// Per-node state and the drawing passes over all nodes (links, markers with branches, labels).
import type { Point } from '../../layout/geom.js';
import type { Viewport } from '../../layout/viewport.js';
import { fadeAlpha } from '../shared/fade.js';
import { lookBlend, newParkMemo, type LookBlend, type ParkMemo } from '../shared/look.js';
import type { SceneAgent } from '../theme.js';
import { drawLeader, drawNodeLabel, newNodeLabel, type LabelMetrics, type LabelStyle, type NodeLabel } from './labels.js';
import {
  capPackets, drawBranches, drawLink, drawMarker, packetCount, packetTravelS, PACKET_RAMP, type LinkStyle,
} from './network.js';
import { clamp01, hashPhase, lookOf, spawnsPackets } from './style.js';

const FLASH_MS = 700;

export interface Node extends NodeLabel {
  x: number; y: number;
  /** 0..1, eased: on the network (1) or not (parked, 0). */
  presence: number;
  phase: number;
  seen: number;
  /** `activity.at` last seen, and the theme clock (s) of the latest tool call. */
  lastAt: number | undefined; toolT: number;
  /** The parked flag over time, so the fresh waiting → parked flip cross-fades like a state change. */
  park: ParkMemo;
  /** Token packets on the link: the eased level (0..8), the capped target, and how far they have travelled (cycles). */
  packetLevel: number; packetTarget: number; packetPhase: number;
}

export function newNode(a: SceneAgent, at: Point | undefined, fallback: Point, frame: number): Node {
  return {
    ...newNodeLabel(), x: at?.x ?? fallback.x, y: at?.y ?? fallback.y, presence: at ? 1 : 0,
    phase: hashPhase(a.id), seen: frame, lastAt: a.activity?.at, toolT: -Infinity, park: newParkMemo(a.parked),
    packetLevel: 0, packetTarget: 0, packetPhase: 0,
  };
}

/**
 * Sets each link's packet target (what its rate gives, scaled down so the whole network stays within the cap) and
 * eases the level towards it at a fixed rate, so a change takes about half a second. The packets travel at the
 * speed the rate gives; their position is a phase that only advances, so a speed change never makes them jump.
 */
export function updatePackets(nodes: Map<string, Node>, agents: readonly SceneAgent[], dt: number): void {
  const counts = agents.map((a) => (a.leavingSince === undefined && spawnsPackets(a) ? packetCount(a.tokensPerMin!) : 0));
  const capped = capPackets(counts);
  const step = PACKET_RAMP * dt;
  agents.forEach((a, i) => {
    const nd = nodes.get(a.id);
    if (!nd) return;
    nd.packetTarget = capped[i];
    const d = nd.packetTarget - nd.packetLevel;
    nd.packetLevel = Math.abs(d) <= step ? nd.packetTarget : nd.packetLevel + Math.sign(d) * step;
    if (nd.packetLevel > 0) {
      nd.packetPhase = (nd.packetPhase + dt / packetTravelS(a.tokensPerMin ?? 0)) % 1;
    }
  });
}

/** What the drawing passes need besides the nodes. */
export interface NodeFrame {
  now: number; t: number; clockS: number;
  hub: Point; hubR: number; nodeR: number; metrics: LabelMetrics; view: Viewport; linkDash: number[];
}

// the previous look and how far the current one has come in (state change or parked flip), reused per node
const blend: LookBlend = { blend: 1, prevState: 'idle', prevParked: false };
const prevLookOf = (b: LookBlend) => lookOf({ state: b.prevState, parked: b.prevParked });

// reused for every node, so the passes allocate nothing per node
const link: LinkStyle = { look: 'idle', hue: 0, alpha: 0, t: 0, phase: 0, sinceTool: Infinity, packets: undefined, packetPhase: 0 };
const label: LabelStyle = { look: 'idle', hue: 0, alpha: 0, t: 0, flash: 0, nx: 0, ny: 0, nodeR: 0, viewW: 0, viewH: 0 };

/** Links and packets (additive), with the previous look cross-fading out after a state change. */
export function drawLinks(g: CanvasRenderingContext2D, draw: readonly SceneAgent[], nodes: Map<string, Node>, f: NodeFrame): void {
  g.globalCompositeOperation = 'lighter';
  for (const a of draw) {
    const nd = nodes.get(a.id)!;
    const alpha = fadeAlpha(a, f.now) * nd.presence;
    lookBlend(a, nd.park, f.now, blend);
    link.hue = a.hue;
    link.t = f.t;
    link.phase = nd.phase;
    link.sinceTool = f.clockS - nd.toolT;
    // without a rate (an old server) the link keeps its decorative packets; with one, only real token packets
    link.packets = a.tokensPerMin === undefined ? undefined : nd.packetLevel;
    link.packetPhase = nd.packetPhase;
    if (blend.blend < 1) {
      link.look = prevLookOf(blend);
      link.alpha = alpha * (1 - blend.blend);
      drawLink(g, f.hub, f.hubR, nd.x, nd.y, f.nodeR, link, f.linkDash, f.view.s);
    }
    link.look = lookOf(a);
    link.alpha = alpha * blend.blend;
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
    lookBlend(a, nd.park, f.now, blend);
    drawBranches(g, nd.x, nd.y, f.nodeR, Math.atan2(nd.y - f.hub.y, nd.x - f.hub.x), a.subagents, look, a.hue, alpha, f.t);
    if (blend.blend < 1) {
      drawMarker(g, nd.x, nd.y, f.nodeR, prevLookOf(blend), a.hue, alpha * (1 - blend.blend), f.t, nd.phase, Infinity);
    }
    drawMarker(g, nd.x, nd.y, f.nodeR, look, a.hue, alpha * blend.blend, f.t, nd.phase, f.clockS - nd.toolT);
  }
}

/** Labels hanging from each node's eased position: all leader lines first, so no line crosses a box. */
export function drawLabels(g: CanvasRenderingContext2D, draw: readonly SceneAgent[], nodes: Map<string, Node>, f: NodeFrame): void {
  for (let pass = 0; pass < 2; pass++) {
    for (const a of draw) {
      const nd = nodes.get(a.id)!;
      const alpha = fadeAlpha(a, f.now) * nd.presence;
      const look = lookOf(a);
      lookBlend(a, nd.park, f.now, blend);
      const prev = prevLookOf(blend);
      const fading = blend.blend < 1 && prev !== look;
      label.hue = a.hue;
      label.t = f.t;
      label.flash = a.prevState !== undefined ? clamp01(1 - (f.now - a.stateChangedAt) / FLASH_MS) : 0;
      label.nx = nd.x;
      label.ny = nd.y;
      label.nodeR = f.nodeR;
      label.viewW = f.view.w;
      label.viewH = f.view.h;
      // while the look cross-fades, the previous one is drawn underneath, fading out (its colour never snaps)
      for (let k = fading ? 0 : 1; k < 2; k++) {
        label.look = k === 0 ? prev : look;
        label.alpha = fading ? alpha * (k === 0 ? 1 - blend.blend : blend.blend) : alpha;
        if (pass === 0) drawLeader(g, nd, f.metrics, nd.x, nd.y, label);
        else drawNodeLabel(g, nd, f.metrics, nd.x, nd.y, label);
      }
    }
  }
}
