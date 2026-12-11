import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUsageService } from '../../../src/server/usage/index.js';

function fakes(stepImpl: () => Promise<void> = async () => {}) {
  let n = 0;
  const tracker = {
    step: vi.fn(stepImpl),
    perSession: vi.fn(() => new Map([['s1', 1200]])),
    buckets: vi.fn(() => []),
    nowPerMin: vi.fn(() => ++n * 100),
  };
  const limits = { read: vi.fn(async () => undefined) };
  return { tracker, limits };
}

describe('usage service', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps the same object for 5 s and then replaces it', async () => {
    const f = fakes();
    const svc = createUsageService({ projectsDir: '/x', dataDir: '/y', now: Date.now, ...f });
    svc.start();
    await vi.advanceTimersByTimeAsync(10);
    const first = svc.current();
    expect(first?.perAgent.get('s1')).toBe(1200);
    expect(first?.usage.burn.bucketMs).toBe(300_000);
    await vi.advanceTimersByTimeAsync(4000);
    expect(svc.current()).toBe(first);
    await vi.advanceTimersByTimeAsync(1500);
    expect(svc.current()).not.toBe(first);
    expect(svc.current()?.usage.burn.nowPerMin).toBe(200);
    svc.stop();
  });

  it('does not overlap steps when one takes longer than stepMs', async () => {
    let active = 0, maxActive = 0;
    const f = fakes(async () => {
      active++; maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 2500));
      active--;
    });
    const svc = createUsageService({ projectsDir: '/x', dataDir: '/y', now: Date.now, ...f });
    svc.start();
    await vi.advanceTimersByTimeAsync(2000);
    expect(f.tracker.step).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(maxActive).toBe(1);
    svc.stop();
  });

  it('still recomputes while a step hangs, and stop ends the loop', async () => {
    const f = fakes(() => new Promise<void>(() => {}));
    const svc = createUsageService({ projectsDir: '/x', dataDir: '/y', now: Date.now, ...f });
    svc.start();
    await vi.advanceTimersByTimeAsync(6000);
    expect(f.tracker.step).toHaveBeenCalledTimes(1);
    expect(svc.current()).toBeDefined();
    svc.stop();
    const calls = f.tracker.nowPerMin.mock.calls.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(f.tracker.nowPerMin.mock.calls.length).toBe(calls);
  });
});

describe('dataDir', () => {
  it('uses the override, the default, and refuses ~/.claude', async () => {
    const { dataDir } = await import('../../../src/server/config.js');
    expect(dataDir({ AI_MONITOR_DATA_DIR: '/tmp/x' }, '/Users/x')).toBe('/tmp/x');
    expect(dataDir({}, '/Users/x', 'darwin')).toBe('/Users/x/Library/Application Support/ai-monitor/usage');
    expect(() => dataDir({ AI_MONITOR_DATA_DIR: '/Users/x/.claude/usage' }, '/Users/x')).toThrow();
  });
});
