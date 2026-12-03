import { describe, it, expect } from 'vitest';
import { runThemeSmoke } from '../../support/themeSmoke.js';
import { createDebugTheme } from '../../../src/web/themes/debug/index.js';
import type { ThemeId } from '../../../src/web/themes/theme.js';
import { getThemeFactory, THEME_ORDER } from '../../../src/web/themes/registry.js';

describe('debug', () => {
  it('smoke', () => {
    runThemeSmoke(createDebugTheme);
  });
  it('registers itself with the registry', () => {
    expect(getThemeFactory('debug')().id).toBe('debug');
    expect(THEME_ORDER).toEqual(['deepsea', 'terminal', 'constellation', 'reef']);
  });
  it('getThemeFactory throws for an id that is not registered', () => {
    expect(() => getThemeFactory('no-such-theme' as ThemeId)).toThrow(/no-such-theme/);
  });
});
