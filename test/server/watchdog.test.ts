import { describe, expect, it, vi } from 'vitest';
import { createWatchdog, SLEEP_GAP_MS, STALL_MS, WATCHDOG_TICK_MS } from '../../src/server/watchdog.js';

/** A manual clock and interval: `tick(ms)` moves time by `ms` and runs the interval callback once (a sleep is one big `ms`). */
function harness(lastPoll: () => number = () => 0) {
  let t = 0;
  let cb: (() => void) | undefined;
  let handle = 0;
  const onStall = vi.fn();
  const clearInterval = vi.fn(() => { cb = undefined; });
  const wd = createWatchdog({
    now: () => t,
    setInterval: (fn, ms) => { expect(ms).toBe(WATCHDOG_TICK_MS); cb = fn; return ++handle as unknown as ReturnType<typeof setInterval>; },
    clearInterval,
    lastPollAt: () => lastPoll(),
    onStall,
  });
  return {
    wd, onStall, clearInterval,
    time: () => t,
    set: (v: number) => { t = v; },
    tick(ms = WATCHDOG_TICK_MS) { t += ms; cb?.(); },
    running: () => cb !== undefined,
  };
}

describe('watchdog', () => {
  it('uses the agreed values', () => {
    expect([WATCHDOG_TICK_MS, STALL_MS, SLEEP_GAP_MS]).toEqual([5000, 30_000, 15_000]);
  });

  it('fires after STALL_MS without a finished poll', () => {
    const h = harness(() => 0);
    h.wd.start();
    for (let i = 0; i < 6; i++) h.tick();   // 30 s: not yet "greater than"
    expect(h.onStall).not.toHaveBeenCalled();
    h.tick();                                // 35 s
    expect(h.onStall).toHaveBeenCalledTimes(1);
  });

  it('does not fire while polls keep finishing', () => {
    let last = 0;
    const h = harness(() => last);
    h.wd.start();
    for (let i = 0; i < 100; i++) { h.tick(); last = h.time() - 1000; }
    expect(h.onStall).not.toHaveBeenCalled();
  });

  it('a tick gap above SLEEP_GAP_MS (sleep) resets the baseline instead of firing, then fires after a further STALL_MS', () => {
    const h = harness(() => 0);
    h.wd.start();
    h.tick();
    h.tick(10 * 60_000);                     // the Mac slept for 10 minutes
    expect(h.onStall).not.toHaveBeenCalled();
    for (let i = 0; i < 6; i++) h.tick();    // 30 s after the reset: still not
    expect(h.onStall).not.toHaveBeenCalled();
    h.tick();
    expect(h.onStall).toHaveBeenCalledTimes(1);
  });

  it('a gap of exactly SLEEP_GAP_MS is not a sleep', () => {
    const h = harness(() => 0);
    h.wd.start();
    h.tick(SLEEP_GAP_MS);
    h.tick(SLEEP_GAP_MS);
    expect(h.onStall).not.toHaveBeenCalled();   // 30 s, not more
    h.tick(SLEEP_GAP_MS);
    expect(h.onStall).toHaveBeenCalledTimes(1);
  });

  it('fires only once and stops its own interval', () => {
    const h = harness(() => 0);
    h.wd.start();
    for (let i = 0; i < 7; i++) h.tick();
    expect(h.onStall).toHaveBeenCalledTimes(1);
    expect(h.running()).toBe(false);
    for (let i = 0; i < 20; i++) h.tick();
    expect(h.onStall).toHaveBeenCalledTimes(1);
  });

  it('stop() clears the interval and nothing fires after it', () => {
    const h = harness(() => 0);
    h.wd.start();
    h.tick();
    h.wd.stop();
    expect(h.clearInterval).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 20; i++) h.tick();
    expect(h.onStall).not.toHaveBeenCalled();
  });

  it('start() twice does not start a second interval', () => {
    const set = vi.fn(() => 1 as unknown as ReturnType<typeof setInterval>);
    const wd = createWatchdog({ now: () => 0, setInterval: set, clearInterval: () => {}, lastPollAt: () => 0, onStall: () => {} });
    wd.start();
    wd.start();
    expect(set).toHaveBeenCalledTimes(1);
  });
});
