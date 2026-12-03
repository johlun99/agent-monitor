import { describe, it, expect } from 'vitest';
import { fitCanvas } from '../../src/web/canvas.js';

describe('canvas', () => {
  it('refits when dpr changes', () => {
    const c = { width: 0, height: 0 };
    const v1 = fitCanvas(c, 1440, 2560, 1);
    expect(c.width).toBe(1440);
    expect(c.height).toBe(2560);
    expect(v1).toMatchObject({ w: 1440, h: 2560, dpr: 1, orientation: 'portrait' });
    const v2 = fitCanvas(c, 2560, 1440, 2);
    expect(c.width).toBe(5120);
    expect(c.height).toBe(2880);
    expect(v2).toMatchObject({ dpr: 2, orientation: 'landscape' });
  });
  it('clamps dpr to 2 and rounds fractional sizes', () => {
    const c = { width: 0, height: 0 };
    const v = fitCanvas(c, 1000.5, 500, 3);
    expect(v.dpr).toBe(2);
    expect(c.width).toBe(2001);
    expect(c.height).toBe(1000);
  });
});
