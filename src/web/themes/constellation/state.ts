// Per-agent and per-project state of the constellation, and the rules that map agent states onto it.
import type { SeaLabel } from '../deepsea/labels.js';
import type { ParkMemo } from '../shared/look.js';
import type { SceneAgent } from '../theme.js';
import type { PlanetLook } from './glow.js';
import type { Trail } from './planet.js';
import type { SystemGeometry } from './system.js';

/** A planet (one agent). Its label (SeaLabel) hangs from its drawn position. */
export interface Planet extends SeaLabel {
  project: string;
  hue: number;
  phase: number;
  /** Position on the orbit (radians, 0 = right, growing clockwise on screen), angular speed (rad/s), both eased. */
  angle: number; speed: number;
  /** Eased orbit radius and planet radius. */
  orbit: number; r: number;
  /** Position this frame. */
  x: number; y: number;
  trail: Trail;
  /** Tail gradient colours (at the planet, at the end), cached per agent. */
  trailHead: string; trailTail: string;
  /** Frame number of the last update that saw this agent. */
  seen: number;
  /** The parked flag over time, so the fresh waiting → parked flip cross-fades like a state change. */
  park: ParkMemo;
}

/** A solar system (one project). Position and sizes ease towards `geo` so nothing jumps when the grid changes. */
export interface Sys {
  name: string; hue: number; phase: number;
  /** Cached `hsl(...)` for the project name. */
  nameColor: string;
  x: number; y: number; sunR: number; rmax: number; outer: number; far: number; planetR: number;
  geo: SystemGeometry;
  /** How busy the system is (0..1, eased): all idle burns lower than working. */
  energy: number; energyTarget: number;
  /** Highest fade alpha of its agents this frame. */
  alpha: number;
  /** Whether any of its agents is parked (draws the far orbit). */
  hasParked: boolean;
  seen: number;
}

/** Where a live agent goes: orbit index (for the speed), orbit radius, and for parked ones a fixed angle. */
export interface Slot { k: number; orbit: number; parkAngle: number | undefined }

export function lookOf(a: Pick<SceneAgent, 'state' | 'parked'>): PlanetLook {
  if (a.state === 'waiting') return a.parked ? 'parked' : 'waiting';
  return a.state;
}

/** Angular speed in rad/s: working `0.5/(1 + k·0.3)` (inner orbits faster), waiting and parked stand still, idle 0.05. */
export function orbitSpeed(look: PlanetLook, k: number): number {
  if (look === 'working') return 0.5 / (1 + k * 0.3);
  return look === 'idle' ? 0.05 : 0;
}

/**
 * The resting angle of parked planet `i` of `n` on the far orbit: alternately on the right and the left edge,
 * just below the horizon, filling downwards. Keeps the top of the cell free for the project name.
 */
export function parkAngle(i: number, n: number): number {
  const step = Math.min(0.11 * Math.PI, (0.3 * Math.PI) / Math.ceil(n / 2));
  const a = 0.14 * Math.PI + Math.floor(i / 2) * step;
  return i % 2 === 0 ? a : Math.PI - a;
}

/** The difference b − a wrapped into (−π, π]. */
export function angleDiff(a: number, b: number): number {
  const d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) return d - Math.PI * 2;
  if (d <= -Math.PI) return d + Math.PI * 2;
  return d;
}

/** Deterministic 0..10 per id, so planets do not start in step. */
export function hashPhase(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 1000;
}
