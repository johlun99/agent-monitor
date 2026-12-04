import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Agent } from '../../src/shared/model.js';

let fsCallback: (() => void) | undefined;
vi.mock('node:fs', async (orig) => {
  const actual = await orig<typeof import('node:fs')>();
  return {
    ...actual,
    watch: (_p: string, _o: unknown, cb: () => void) => {
      fsCallback = cb;
      return { close() {}, on() {} };
    },
  };
});

const { createSnapshotHub } = await import('../../src/server/hub.js');

const agent = (id: string): Agent => ({
  id, source: 'claude-code', name: id, project: 'p', cwd: '/', kind: 'interactive', state: 'idle',
  parked: false, hasProcess: true, subagents: [], startedAt: 0, lastActivityAt: 0,
});

function fakeSource(initial: Agent[] = [agent('a')]) {
  const s = {
    agents: initial,
    fail: false,
    calls: 0,
    id: 'fake',
    async snapshot() {
      s.calls++;
      if (s.fail) throw new Error('boom');
      return s.agents;
    },
    watchPaths: () => ['/x/projects'],
  };
  return s;
}

describe('snapshot hub', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fsCallback = undefined;
  });
  afterEach(() => vi.useRealTimers());

  it('emits after the first poll', async () => {
    const hub = createSnapshotHub({ source: fakeSource() });
    const got = vi.fn();
    hub.subscribe(got);
    hub.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(got).toHaveBeenCalledTimes(1);
    expect(hub.current().agents).toHaveLength(1);
    hub.stop();
  });

  it('is not ready until the first poll has completed', async () => {
    let release!: (a: Agent[]) => void;
    const source = { id: 'slow', snapshot: () => new Promise<Agent[]>((r) => (release = r)), watchPaths: () => [] };
    const hub = createSnapshotHub({ source });
    expect(hub.ready()).toBe(false);
    hub.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(hub.ready()).toBe(false);
    release([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(hub.ready()).toBe(true);
    expect(hub.current().agents).toEqual([]);
    hub.stop();
  });

  it('a failing first poll still makes it ready, with the empty snapshot as a real result', async () => {
    const source = fakeSource();
    source.fail = true;
    const hub = createSnapshotHub({ source });
    const got = vi.fn();
    hub.subscribe(got);
    hub.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(hub.ready()).toBe(true);
    expect(hub.current().agents).toEqual([]);
    expect(got).toHaveBeenCalledTimes(1);
    source.fail = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(hub.current().agents).toHaveLength(1);
    expect(got).toHaveBeenCalledTimes(2);
    hub.stop();
  });

  it('does not emit when only `at` changed', async () => {
    let t = 1000;
    const hub = createSnapshotHub({ source: fakeSource(), now: () => (t += 500) });
    const got = vi.fn();
    hub.subscribe(got);
    hub.start();
    await vi.advanceTimersByTimeAsync(3500);
    expect(got).toHaveBeenCalledTimes(1);
    hub.stop();
  });

  it('emits on an fs event after 150 ms and not before', async () => {
    const source = fakeSource();
    const hub = createSnapshotHub({ source, pollMs: 100_000, debounceMs: 150 });
    const got = vi.fn();
    hub.subscribe(got);
    hub.start();
    await vi.advanceTimersByTimeAsync(0);
    got.mockClear();
    source.agents = [agent('a'), agent('b')];
    fsCallback!();
    await vi.advanceTimersByTimeAsync(149);
    expect(got).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(got).toHaveBeenCalledTimes(1);
    hub.stop();
  });

  it('keeps the last snapshot when source throws', async () => {
    const source = fakeSource();
    const hub = createSnapshotHub({ source });
    hub.start();
    await vi.advanceTimersByTimeAsync(0);
    source.fail = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(hub.current().agents).toHaveLength(1);
    hub.stop();
  });

  it('isolates a throwing listener from other listeners', async () => {
    const hub = createSnapshotHub({ source: fakeSource() });
    const good = vi.fn();
    hub.subscribe(() => {
      throw new Error('bad listener');
    });
    hub.subscribe(good);
    hub.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(good).toHaveBeenCalledTimes(1);
    expect(hub.current().agents).toHaveLength(1);
    hub.stop();
  });

  it('never overlaps polls', async () => {
    let release!: (a: Agent[]) => void;
    let calls = 0;
    const source = {
      id: 'slow',
      snapshot: () => {
        calls++;
        return new Promise<Agent[]>((r) => (release = r));
      },
      watchPaths: () => ['/x/projects'],
    };
    const hub = createSnapshotHub({ source, pollMs: 1000, debounceMs: 150 });
    hub.start();
    await vi.advanceTimersByTimeAsync(3500);
    fsCallback!();
    await vi.advanceTimersByTimeAsync(200);
    expect(calls).toBe(1);
    release([agent('a')]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toBe(2);
    hub.stop();
  });

  it('polls every 1000 ms', async () => {
    const source = fakeSource();
    const hub = createSnapshotHub({ source });
    hub.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(source.calls).toBe(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(source.calls).toBe(4);
    hub.stop();
  });

  it('lastPollAt starts at creation, advances on success and on a throwing source, and ignores an unchanged list', async () => {
    let t = 1000;
    const source = fakeSource();
    const hub = createSnapshotHub({ source, now: () => t });
    expect(hub.lastPollAt()).toBe(1000);
    t = 2000;
    hub.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(hub.lastPollAt()).toBe(2000);
    t = 3000;
    await vi.advanceTimersByTimeAsync(1000); // same agents: snapshot.at stays, the poll still finished
    expect(hub.lastPollAt()).toBe(3000);
    expect(hub.current().at).toBe(2000);
    source.fail = true;
    t = 4000;
    await vi.advanceTimersByTimeAsync(1000);
    expect(hub.lastPollAt()).toBe(4000);
    hub.stop();
  });

  it('lastPollAt does not advance while a poll never finishes', async () => {
    let t = 1000;
    const source = { id: 'stuck', snapshot: () => new Promise<Agent[]>(() => {}), watchPaths: () => [] };
    const hub = createSnapshotHub({ source, now: () => t });
    hub.start();
    t = 9000;
    await vi.advanceTimersByTimeAsync(5000);
    expect(hub.lastPollAt()).toBe(1000);
    hub.stop();
  });

  describe('usage', () => {
    const usageOf = (perAgent: Record<string, number>, nowPerMin = 0) => ({
      current: () => ({
        usage: { burn: { bucketMs: 300_000, buckets: [], nowPerMin }, top: [] },
        perAgent: new Map(Object.entries(perAgent)),
      }),
    });

    it('sets tokensPerMin only on agents present in perAgent', async () => {
      const hub = createSnapshotHub({ source: fakeSource([agent('a'), agent('b')]), usage: usageOf({ a: 500 }) });
      hub.start();
      await vi.advanceTimersByTimeAsync(0);
      const [a, b] = hub.current().agents;
      expect(a.tokensPerMin).toBe(500);
      expect('tokensPerMin' in b).toBe(false);
      hub.stop();
    });

    it('top holds only living agents, at most 4, sorted by rate', async () => {
      const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
      const agents = ids.map((id) => ({ ...agent(id), hasProcess: id !== 'f' }));
      const rates = { a: 100, b: 600, c: 300, d: 500, e: 200, f: 9000 };
      const hub = createSnapshotHub({ source: fakeSource(agents), usage: usageOf(rates) });
      hub.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(hub.current().usage?.top.map((t) => t.agentId)).toEqual(['b', 'd', 'c', 'e']);
      hub.stop();
    });

    it('leaves the snapshot without a usage key when no usage option is given', async () => {
      const hub = createSnapshotHub({ source: fakeSource() });
      hub.start();
      await vi.advanceTimersByTimeAsync(0);
      expect('usage' in hub.current()).toBe(false);
      hub.stop();
    });

    it('broadcasts a changed usage with unchanged agents, at most every 5 s', async () => {
      let cached = { n: 0 };
      let cachedAt = -Infinity;
      const usage = {
        current: () => {
          // Mimics the service: a new object at most every 5 s.
          if (Date.now() - cachedAt >= 5000) { cachedAt = Date.now(); cached = { n: cached.n + 1 }; }
          return { usage: { burn: { bucketMs: 300_000, buckets: [], nowPerMin: cached.n }, top: [] }, perAgent: new Map<string, number>() };
        },
      };
      const hub = createSnapshotHub({ source: fakeSource(), usage });
      const got = vi.fn();
      hub.subscribe(got);
      hub.start();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(got.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(got.mock.calls.length).toBeLessThanOrEqual(3);
      hub.stop();
    });

    it('is not affected by a usage service whose tracker hangs', async () => {
      const { createUsageService } = await import('../../src/server/usage/index.js');
      const svc = createUsageService({
        projectsDir: '/x', dataDir: '/y',
        tracker: { step: () => new Promise<void>(() => {}), perSession: () => new Map(), buckets: () => [], nowPerMin: () => 0 },
        limits: { read: async () => undefined },
      });
      const hub = createSnapshotHub({ source: fakeSource(), usage: svc });
      hub.start();
      svc.start();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(Date.now() - hub.lastPollAt()).toBeLessThanOrEqual(1000);
      hub.stop();
      svc.stop();
    });
  });
});
