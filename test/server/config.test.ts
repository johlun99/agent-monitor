import { describe, it, expect } from 'vitest';
import { parseParkHours } from '../../src/server/config.js';
import { PARKED_AFTER_MS } from '../../src/shared/model.js';

describe('AI_MONITOR_PARK_HOURS', () => {
  it('defaults to PARKED_AFTER_MS when unset or empty', () => {
    expect(parseParkHours(undefined)).toEqual({ ok: true, ms: PARKED_AFTER_MS });
    expect(parseParkHours('')).toEqual({ ok: true, ms: PARKED_AFTER_MS });
  });

  it.each([['4', 4 * 3_600_000], ['24', 24 * 3_600_000], ['0.5', 1_800_000], ['1.25', 4_500_000], [' 2 ', 7_200_000]])('%s h', (raw, ms) => {
    expect(parseParkHours(raw)).toEqual({ ok: true, ms });
  });

  it.each(['0', '-1', 'abc', '8h', 'Infinity', 'NaN', '1e400', '0x10'])('rejects %s', (raw) => {
    const r = parseParkHours(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toContain('AI_MONITOR_PARK_HOURS');
      expect(r.message).toContain(raw);
      expect(r.message).not.toContain('\n');
    }
  });
});
