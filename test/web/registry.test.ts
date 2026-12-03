import { describe, it, expect } from 'vitest';
import { getThemeFactory } from '../../src/web/themes/registry.js';

// registry.ts is the only import here on purpose: it must load the themes by itself. Themes register through
// store.ts, so there is no import cycle.
describe('registry', () => {
  it('loads themes through import.meta.glob even when it is the entry module', () => {
    expect(getThemeFactory('debug')().name).toBe('Debug');
  });
});
