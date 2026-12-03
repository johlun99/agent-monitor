import { describe, it, expect } from 'vitest';
import { cleanText, collapseText, lastSentence } from '../../../src/server/sources/claude/text.js';

describe('text', () => {
  it('strips bold and collapses whitespace', () => {
    expect(cleanText('**Väntar på dig:** vilken väg\nvill du ta?')).toBe('Väntar på dig: vilken väg vill du ta?');
  });

  it('removes backticks and heading hashes', () => {
    expect(cleanText('## Rubrik\nKör `npm test` nu')).toBe('Rubrik Kör npm test nu');
    expect(cleanText('# Titel')).toBe('Titel');
    expect(cleanText('__fet__ och *kursiv* och [länk](https://x.y)')).toBe('fet och kursiv och länk');
  });

  it('shortens long text to max with an ellipsis', () => {
    const out = cleanText('a'.repeat(300));
    expect(out).toHaveLength(140);
    expect(out.endsWith('…')).toBe(true);
    expect(cleanText('a'.repeat(300), 20)).toHaveLength(20);
    expect(cleanText('kort')).toBe('kort');
  });

  it('lastSentence picks the final sentence', () => {
    expect(lastSentence('Jag har läst filerna. **Väntar på dig:** vilken väg\nvill du ta?'))
      .toBe('Väntar på dig: vilken väg vill du ta?');
    expect(lastSentence('Bara en fråga?')).toBe('Bara en fråga?');
  });
});

describe('collapseText', () => {
  it('only collapses whitespace and shortens', () => {
    expect(collapseText('  rm  *.js\n  __init__.py **x** ')).toBe('rm *.js __init__.py **x**');
    expect(collapseText('abcdef', 4)).toBe('abc…');
  });
});
