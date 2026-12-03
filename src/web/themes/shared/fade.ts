import { FADE_OUT_MS } from '../../../shared/model.js';
import type { SceneAgent } from '../theme.js';

export const FADE_IN_MS = 900;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Opacity of an agent at `now` (ms): 0 at `appearedAt`, eased (smoothstep) to 1 over `fadeInMs`; once
 * `leavingSince` is set it falls linearly to 0 over FADE_OUT_MS.
 */
export function fadeAlpha(a: Pick<SceneAgent, 'appearedAt' | 'leavingSince'>, now: number, fadeInMs = FADE_IN_MS): number {
  const inA = clamp01((now - a.appearedAt) / fadeInMs);
  const outA = a.leavingSince === undefined ? 1 : 1 - clamp01((now - a.leavingSince) / FADE_OUT_MS);
  return inA * inA * (3 - 2 * inA) * outA;
}
