import { describe, it, expect } from 'vitest';
import { projectHue } from '../../src/shared/color.js';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function name(r: () => number) {
  const len = 3 + Math.floor(r() * 12);
  let s = '';
  for (let i = 0; i < len; i++) s += String.fromCharCode(97 + Math.floor(r() * 26));
  return s;
}

describe('projectHue', () => {
  it('projectHue is stable', () => {
    expect(projectHue('ai-monitor')).toBe(projectHue('ai-monitor'));
  });
  it('never in amber band', () => {
    const r = rng(42);
    for (let i = 0; i < 10000; i++) {
      const h = projectHue(name(r));
      expect(h >= 0 && h < 360).toBe(true);
      expect(h < 25 || h > 55).toBe(true);
    }
  });
  it('spreads hues', () => {
    const buckets = new Set<number>();
    for (let i = 0; i < 50; i++) buckets.add(Math.floor(projectHue(`project-${i}`) / 60));
    expect(buckets.size).toBeGreaterThanOrEqual(5);
  });
});
