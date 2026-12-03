import { describe, it, expect } from 'vitest';
import { truncateToWidth } from '../../../src/web/layout/text.js';

const measure = (s: string) => [...s].length * 7;

describe('truncateToWidth', () => {
  it('leaves fitting text alone', () => {
    expect(truncateToWidth('hello', 35, measure)).toBe('hello');
    expect(truncateToWidth('hello', 1000, measure)).toBe('hello');
  });

  it('truncates with an ellipsis that fits', () => {
    for (const maxW of [7, 14, 20, 34, 50]) {
      const out = truncateToWidth('implementing the layout helpers', maxW, measure);
      expect(out.endsWith('…')).toBe(true);
      expect(measure(out)).toBeLessThanOrEqual(maxW);
    }
    expect(truncateToWidth('abcdefgh', 35, measure)).toBe('abcd…');
  });

  it('works with a proportional measure', () => {
    const prop = (s: string) => [...s].reduce((w, ch) => w + (ch === 'm' ? 12 : ch === 'i' ? 3 : 7), 0);
    const out = truncateToWidth('mmmiiimmmiii', 40, prop);
    expect(out.endsWith('…')).toBe(true);
    expect(prop(out)).toBeLessThanOrEqual(40);
  });

  it('does not split surrogate pairs', () => {
    const out = truncateToWidth('ab😀😀😀😀', 28, measure);
    expect(out).toBe('ab😀…');
  });

  it('empty string gives empty string', () => {
    expect(truncateToWidth('', 10, measure)).toBe('');
    expect(truncateToWidth('', 0, measure)).toBe('');
  });

  it('gives empty string when not even the ellipsis fits', () => {
    expect(truncateToWidth('hello', 3, measure)).toBe('');
  });
});
