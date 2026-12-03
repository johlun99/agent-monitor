import { describe, it, expect } from 'vitest';
import { makeViewport, VIEWPORTS } from '../../../src/web/layout/viewport.js';

describe('viewport', () => {
  it('portrait scale', () => {
    expect(makeViewport(1440, 2560, 1)).toMatchObject({ orientation: 'portrait', s: 4, dpr: 1 });
  });
  it('clamps dpr to 2', () => {
    expect(makeViewport(2560, 1440, 3).dpr).toBe(2);
  });
  it('presets', () => {
    expect(VIEWPORTS).toEqual({
      studio: { w: 2560, h: 1440, dpr: 2 },
      macbook: { w: 1728, h: 1117, dpr: 2 },
      dell: { w: 1440, h: 2560, dpr: 1 },
    });
  });
});
