import { describe, it, expect } from 'vitest';
import { lookBlend, newParkMemo, STATE_BLEND_MS, trackParked, type LookBlend } from '../../../src/web/themes/shared/look.js';

const out = (): LookBlend => ({ blend: 0, prevState: 'idle', prevParked: false });

describe('lookBlend', () => {
  it('settled: blend 1', () => {
    const m = newParkMemo(false);
    expect(lookBlend({ state: 'waiting', parked: false, stateChangedAt: 0 }, m, 5000, out())).toMatchObject({ blend: 1 });
  });

  it('a park flip without a state change fades from the fresh waiting look', () => {
    const m = newParkMemo(false);
    trackParked(m, true, 10_000);
    const a = { state: 'waiting' as const, parked: true, prevState: 'working' as const, stateChangedAt: 0 };
    expect(lookBlend(a, m, 10_000 + STATE_BLEND_MS / 2, out())).toEqual({ blend: 0.5, prevState: 'waiting', prevParked: false });
    expect(lookBlend(a, m, 10_000 + STATE_BLEND_MS, out()).blend).toBe(1);
  });

  it('a state change fades from the previous state, with the parked flag it had then', () => {
    const m = newParkMemo(true);
    trackParked(m, false, 10_000);   // parked waiting → working in one snapshot
    const a = { state: 'working' as const, parked: false, prevState: 'waiting' as const, stateChangedAt: 10_000 };
    expect(lookBlend(a, m, 10_000 + 90, out())).toEqual({ blend: 0.1, prevState: 'waiting', prevParked: true });

    const m2 = newParkMemo(false);   // fresh waiting → working
    const b = { state: 'working' as const, parked: false, prevState: 'waiting' as const, stateChangedAt: 10_000 };
    expect(lookBlend(b, m2, 10_000 + 90, out())).toEqual({ blend: 0.1, prevState: 'waiting', prevParked: false });
  });

  it('trackParked ignores an unchanged flag', () => {
    const m = newParkMemo(false);
    trackParked(m, false, 5);
    expect(m.parkedChangedAt).toBe(-Infinity);
  });
});
