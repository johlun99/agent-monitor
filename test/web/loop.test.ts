import { describe, it, expect } from 'vitest';
import { startLoop } from '../../src/web/loop.js';

function harness() {
  let cb: FrameRequestCallback | null = null;
  let ts = 0;
  const listeners: Record<string, () => void> = {};
  const doc = {
    hidden: false,
    addEventListener(type: string, l: () => void) { listeners[type] = l; },
  };
  const raf = (c: FrameRequestCallback) => { cb = c; return 1; };
  /** advance simulated time by `ms` in 60 Hz ticks (a hidden page gets no rAF ticks, like a browser) */
  const run = (ms: number) => {
    const end = ts + ms;
    while (ts < end - 1e-6) {
      ts += 1000 / 60;
      if (doc.hidden) continue;
      const c = cb; cb = null; c?.(ts);
    }
  };
  const setHidden = (h: boolean) => { doc.hidden = h; listeners['visibilitychange']?.(); };
  return { doc: doc as unknown as Pick<Document, 'hidden' | 'addEventListener'>, raf, run, setHidden, hasPending: () => cb !== null };
}

describe('loop', () => {
  it('30 fps on a 60 Hz rAF gives 30 frames per simulated second', () => {
    const h = harness();
    const frames: number[] = [];
    const stop = startLoop({ fps: 30, onFrame: (t, dt) => frames.push(dt), raf: h.raf, doc: h.doc });
    h.run(1000);
    expect(frames.length).toBeGreaterThanOrEqual(29);
    expect(frames.length).toBeLessThanOrEqual(31);
    h.run(2000);
    expect(frames.length).toBeGreaterThanOrEqual(89);
    expect(frames.length).toBeLessThanOrEqual(91);
    stop();
  });

  it('passes t in seconds and dt about 1/30', () => {
    const h = harness();
    const seen: [number, number][] = [];
    const stop = startLoop({ fps: 30, onFrame: (t, dt) => seen.push([t, dt]), raf: h.raf, doc: h.doc });
    h.run(500);
    const [t, dt] = seen[seen.length - 1];
    expect(t).toBeGreaterThan(0.4);
    expect(t).toBeLessThan(0.6);
    expect(dt).toBeCloseTo(1 / 30, 2);
    stop();
  });

  it('hidden gives no calls; visible again resumes with dt <= 0.1', () => {
    const h = harness();
    const dts: number[] = [];
    const stop = startLoop({ fps: 30, onFrame: (_t, dt) => dts.push(dt), raf: h.raf, doc: h.doc });
    h.run(500);
    h.setHidden(true);
    const before = dts.length;
    h.run(60_000);
    expect(dts.length).toBe(before);
    h.setHidden(false);
    h.run(500);
    expect(dts.length).toBeGreaterThan(before);
    expect(Math.max(...dts)).toBeLessThanOrEqual(0.1);
    stop();
  });

  it('stop ends the loop', () => {
    const h = harness();
    let n = 0;
    const stop = startLoop({ fps: 30, onFrame: () => { n++; }, raf: h.raf, doc: h.doc });
    h.run(200);
    stop();
    const at = n;
    h.run(1000);
    expect(n).toBe(at);
  });
});
