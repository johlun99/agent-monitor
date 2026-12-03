import { describe, it, expect } from 'vitest';
import { getThemeFactory, listThemes, registerTheme } from '../../src/web/themes/store.js';
import type { Theme } from '../../src/web/themes/theme.js';

// Deliberately does not import registry.ts: the store must work on its own (no import cycle with themes).
describe('theme store', () => {
  const make = (): Theme => ({
    id: 'reef', name: 'Test', init() {}, resize() {}, update() {}, render() {}, dispose() {},
  });
  it('registers and retrieves a factory', () => {
    expect(() => getThemeFactory('reef')).toThrow(/reef/);
    registerTheme(make);
    expect(getThemeFactory('reef')).toBe(make);
    expect(listThemes()).toContain('reef');
  });
});
