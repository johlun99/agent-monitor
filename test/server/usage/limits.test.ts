import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mkdtemp, writeFile, utimes, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const reads = vi.hoisted(() => ({ n: 0 }));
vi.mock('node:fs/promises', async () => {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  return { ...actual, readFile: ((...a: Parameters<typeof actual.readFile>) => { reads.n++; return actual.readFile(...a); }) as typeof actual.readFile };
});

import { computeLimits, createLimitsReader, type RawLatest, type Sample } from '../../../src/server/usage/limits.js';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const latest = (over: Partial<RawLatest> = {}, pct = 64, resetsAt = NOW + 72 * MIN): RawLatest => ({
  at: NOW, fiveHour: { pct, resetsAt }, sevenDay: { pct: 10, resetsAt: NOW + 3.5 * DAY }, ...over,
});
const s = (...v: [number, number][]): Sample[] => v.map(([m, five]) => ({ at: NOW + m * MIN, five, seven: 10 }));

describe('computeLimits projection', () => {
  it('projects 24 %/h hitting 100 % in 90 min, after the reset', () => {
    const r = computeLimits(latest(), s([-60, 40], [-30, 52], [0, 64]), NOW);
    expect(r.projection).toEqual({ ratePerHour: 24, hitsAt: NOW + 90 * MIN, beforeReset: false });
    expect(r.stale).toBe(false);
  });
  // The brief expects false here, but hitsAt (+90) < resetsAt (+120) is true under rule 4; the rule wins.
  it('is true with the reset at +120 min, since +90 is before it', () => {
    const r = computeLimits(latest({}, 64, NOW + 120 * MIN), s([-60, 40], [-30, 52], [0, 64]), NOW);
    expect(r.projection?.beforeReset).toBe(true);
  });
  it('equal to reset counts as false', () => {
    const r = computeLimits(latest(), s([-60, 34], [-30, 49], [0, 64]), NOW);
    expect(r.projection).toEqual({ ratePerHour: 30, hitsAt: NOW + 72 * MIN, beforeReset: false });
  });
  it('true when hit before the reset', () => {
    const r = computeLimits(latest(), s([-60, 28], [-30, 46], [0, 64]), NOW);
    expect(r.projection).toEqual({ ratePerHour: 36, hitsAt: NOW + 60 * MIN, beforeReset: true });
  });
  it('flat or falling rate has no hitsAt', () => {
    const r = computeLimits(latest(), s([-40, 64], [0, 64]), NOW);
    expect(r.projection).toEqual({ ratePerHour: 0, beforeReset: false });
  });
  it('expired window gives pct 0 and no projection', () => {
    const r = computeLimits(latest({}, 64, NOW - 1), s([-60, 40], [-30, 52], [0, 64]), NOW);
    expect(r.session.pct).toBe(0);
    expect(r.session.resetsAt).toBe(NOW - 1);
    expect(r.projection).toBeUndefined();
  });
  it('expired week window gives pct 0', () => {
    const r = computeLimits(latest({ sevenDay: { pct: 80, resetsAt: NOW - 1 } }), [], NOW);
    expect(r.week.pct).toBe(0);
  });
  it('stale data gives stale true and no projection', () => {
    const r = computeLimits(latest({ at: NOW - 61 * MIN }), s([-60, 40], [-30, 52], [0, 64]), NOW);
    expect(r.stale).toBe(true);
    expect(r.updatedAt).toBe(NOW - 61 * MIN);
    expect(r.projection).toBeUndefined();
  });
  it('ignores samples from before the session window start, boundary included', () => {
    const resetsAt = NOW + 4 * 60 * MIN - 30 * MIN; // window start = NOW - 90 min; the 60 min bound wins
    const r = computeLimits(latest({}, 64, resetsAt), s([-120, 0], [-60, 40], [-30, 52], [0, 64]), NOW);
    expect(r.projection?.ratePerHour).toBe(24);
    // reset +220 min: window start is NOW - 80 min, so the 60 min bound still wins
    const r2 = computeLimits(latest({}, 64, NOW + 220 * MIN), s([-70, 1], [-20, 40], [0, 64]), NOW);
    expect(r2.projection).toBeDefined(); // -70 ignored; -20 and 0 span 20 min
    expect(r2.projection?.ratePerHour).toBe(72);
  });
  it('a burst followed by rest does not warn: the latest reading is the end point of the fit', () => {
    // Samples only exist when a percentage changes: 30 at -55 min and 36 at -45 min, then nothing while it rested.
    const r = computeLimits(latest({ at: NOW - MIN }, 36, NOW + 120 * MIN), s([-55, 30], [-45, 36]), NOW);
    expect(r.projection?.beforeReset).toBe(false);
    expect(r.projection?.ratePerHour).toBeLessThan(12);
  });
  it('needs 2 samples spanning at least 10 min', () => {
    expect(computeLimits(latest(), s([0, 64]), NOW).projection).toBeUndefined();
    expect(computeLimits(latest(), s([-9, 60], [0, 64]), NOW).projection).toBeUndefined();
    expect(computeLimits(latest(), s([-10, 60], [0, 64]), NOW).projection).toBeDefined();
  });
  it('evenPacePct is 50 halfway through the week', () => {
    expect(computeLimits(latest(), [], NOW).week.evenPacePct).toBe(50);
  });
  it('evenPacePct is clamped', () => {
    expect(computeLimits(latest({ sevenDay: { pct: 1, resetsAt: NOW + 8 * DAY } }), [], NOW).week.evenPacePct).toBe(0);
    expect(computeLimits(latest({ sevenDay: { pct: 1, resetsAt: NOW - DAY } }), [], NOW).week.evenPacePct).toBe(100);
  });
});

describe('createLimitsReader', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'limits-')); });
  const put = async (pct: number, mtimeSec: number) => {
    await writeFile(join(dir, 'latest.json'), JSON.stringify(latest({ at: NOW }, pct)));
    await utimes(join(dir, 'latest.json'), mtimeSec, mtimeSec);
  };

  it('returns undefined for a missing directory', async () => {
    expect(await createLimitsReader(join(dir, 'nope')).read(NOW)).toBeUndefined();
  });
  it('returns undefined for a broken file', async () => {
    await writeFile(join(dir, 'latest.json'), '{nope');
    expect(await createLimitsReader(dir).read(NOW)).toBeUndefined();
  });
  it('rereads on changed mtime only', async () => {
    await put(10, 1000);
    await writeFile(join(dir, 'samples.jsonl'), JSON.stringify({ at: NOW, five: 10, seven: 1 }) + '\nbroken\n');
    const r = createLimitsReader(dir);
    expect((await r.read(NOW))?.session.pct).toBe(10);
    reads.n = 0;
    expect((await r.read(NOW))?.session.pct).toBe(10);
    expect(reads.n).toBe(0);
    await put(20, 2000);
    expect((await r.read(NOW))?.session.pct).toBe(20);
    expect(reads.n).toBeGreaterThan(0);
    await rm(dir, { recursive: true });
  });
});
