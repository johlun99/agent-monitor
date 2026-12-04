// Fonts, colours and small helpers shared by the terminal theme's modules.
import type { SceneAgent } from '../theme.js';

export const MONO = 'Menlo, "SF Mono", monospace';

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const clamp01 = (v: number) => clamp(v, 0, 1);

/** Amber `hsl(38 100% 62%)` (AMBER in shared/color.ts) as a hue, so alpha can vary. Only for waiting. */
export const AMBER_H = 38;

/** The green phosphor, the theme's base colour, at alpha a. */
export const phosphor = (a: number) => `rgba(110,255,165,${a})`;
/** Dim phosphor for secondary text. */
export const phosphorDim = (a: number) => `rgba(70,190,115,${a})`;

/** Where an agent is shown: on the network (working, waiting, idle) or in the PARKED list. */
export type NodeLook = 'working' | 'waiting' | 'idle' | 'parked';

export function lookOf(a: Pick<SceneAgent, 'state' | 'parked'>): NodeLook {
  if (a.state === 'waiting') return a.parked ? 'parked' : 'waiting';
  return a.state;
}

/** The node colour as an `hsla()` string: project hue for working (bright) and idle (dim), amber for waiting. */
export function nodeColor(look: NodeLook, hue: number, a: number, dl = 0): string {
  switch (look) {
    case 'waiting': return `hsla(${AMBER_H} 100% ${62 + dl}% / ${a})`;
    case 'parked': return `hsla(${AMBER_H} 55% ${50 + dl}% / ${a})`;
    case 'idle': return `hsla(${hue} 28% ${52 + dl}% / ${a})`;
    default: return `hsla(${hue} 100% ${62 + dl}% / ${a})`;
  }
}

/** Deterministic pseudo random in [0,1) for integer i and channel c. */
export function rnd(i: number, c: number): number {
  const v = Math.sin(i * 127.1 + c * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

/** A stable phase 0..10 per agent id, so nodes do not animate in sync. */
export function hashPhase(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 1000;
}

/** `HH:MM:SS` in local time. */
export function clock(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** A working agent with a token rate shows it on its label. */
export const showsRate = (a: Pick<SceneAgent, 'state' | 'parked' | 'tokensPerMin'>) =>
  lookOf(a) === 'working' && a.tokensPerMin !== undefined && a.tokensPerMin > 0;

/** Token packets only run on a live, working agent that burned tokens in the last minute (rate 0 or no process: none). */
export const spawnsPackets = (a: Pick<SceneAgent, 'state' | 'parked' | 'hasProcess' | 'tokensPerMin'>) =>
  a.hasProcess && lookOf(a) === 'working' && a.tokensPerMin !== undefined && a.tokensPerMin > 0;
