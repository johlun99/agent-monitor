// Cross-fading an agent's look: after a state change, and when a waiting agent turns parked (or back).
import type { AgentState } from '../../../shared/model.js';
import type { SceneAgent } from '../theme.js';

/** How long the previous look takes to fade out. */
export const STATE_BLEND_MS = 900;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Per-body memory of `parked`. Crossing the parked limit keeps `state` (and so `stateChangedAt`), so the scene
 * has no change to blend: the theme notices the flip itself.
 */
export interface ParkMemo { parked: boolean; prevParked: boolean; parkedChangedAt: number }

/** A body seen for the first time starts settled: no flip to fade. */
export function newParkMemo(parked: boolean): ParkMemo {
  return { parked, prevParked: parked, parkedChangedAt: -Infinity };
}

/** Call once per update with the agent's current flag. */
export function trackParked(m: ParkMemo, parked: boolean, now: number): void {
  if (parked === m.parked) return;
  m.prevParked = m.parked;
  m.parked = parked;
  m.parkedChangedAt = now;
}

/** The look to fade out (`prevState`, `prevParked`) and how far the current look has come in (`blend`, 1 = settled). */
export interface LookBlend { blend: number; prevState: AgentState; prevParked: boolean }

/**
 * The most recent of the two transitions wins: a state change (`prevState`, `stateChangedAt`) or a park flip.
 * When both happen at once (a parked agent starts working) the previous look is the parked one. Writes into `out`.
 */
export function lookBlend(a: Pick<SceneAgent, 'state' | 'parked' | 'prevState' | 'stateChangedAt'>, m: ParkMemo, now: number, out: LookBlend): LookBlend {
  const stateB = a.prevState !== undefined ? clamp01((now - a.stateChangedAt) / STATE_BLEND_MS) : 1;
  const parkB = clamp01((now - m.parkedChangedAt) / STATE_BLEND_MS);
  if (stateB >= 1 && parkB >= 1) {
    out.blend = 1;
    out.prevState = a.state;
    out.prevParked = a.parked;
  } else if (stateB <= parkB) {
    out.blend = stateB;
    out.prevState = a.prevState!;
    out.prevParked = m.parkedChangedAt >= a.stateChangedAt ? m.prevParked : m.parked;
  } else {
    out.blend = parkB;
    out.prevState = a.state;
    out.prevParked = m.prevParked;
  }
  return out;
}
