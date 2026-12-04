import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { USAGE_STALE_MS, type UsageLimits, type UsageWindow } from '../../shared/model.js';

export interface RawLatest { at: number; fiveHour: UsageWindow; sevenDay: UsageWindow }
export interface Sample { at: number; five: number; seven: number }

const MIN = 60_000;
const HOUR = 60 * MIN;
const WEEK = 7 * 24 * HOUR;
const MIN_SPAN_MS = 10 * MIN;

// An expired window has been reset; the next resetsAt is unknown, so it is kept as is.
const live = (w: UsageWindow, now: number): UsageWindow => (w.resetsAt <= now ? { pct: 0, resetsAt: w.resetsAt } : { ...w });

export function computeLimits(latest: RawLatest, samples: Sample[], now: number): UsageLimits {
  const session = live(latest.fiveHour, now);
  const sevenDay = live(latest.sevenDay, now);
  const evenPacePct = Math.min(100, Math.max(0, ((now - (sevenDay.resetsAt - WEEK)) / WEEK) * 100));
  const stale = now - latest.at > USAGE_STALE_MS;
  const out: UsageLimits = { session, week: { ...sevenDay, evenPacePct }, updatedAt: latest.at, stale };
  if (stale || latest.fiveHour.resetsAt <= now) return out;

  const from = Math.max(now - HOUR, session.resetsAt - 5 * HOUR);
  const pts = samples.filter((p) => p.at >= from && p.at <= now);
  // The statusline only writes a sample when a percentage changes, so after a burst and some rest the last sample is
  // old. The latest reading is the current end point of the fit (skipped when it duplicates the last sample).
  const lastAt = pts.length ? Math.max(...pts.map((p) => p.at)) : -Infinity;
  if (latest.at >= from && latest.at <= now && latest.at > lastAt) pts.push({ at: latest.at, five: session.pct, seven: sevenDay.pct });
  if (pts.length < 2) return out;
  const t0 = Math.min(...pts.map((p) => p.at));
  if (Math.max(...pts.map((p) => p.at)) - t0 < MIN_SPAN_MS) return out;

  // Least-squares slope of `five` against time, in hours.
  const xs = pts.map((p) => (p.at - t0) / HOUR);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = pts.reduce((a, p) => a + p.five, 0) / pts.length;
  let num = 0, den = 0;
  xs.forEach((x, i) => { num += (x - mx) * (pts[i]!.five - my); den += (x - mx) ** 2; });
  const ratePerHour = Math.round((num / den) * 1e6) / 1e6;
  if (ratePerHour <= 0) { out.projection = { ratePerHour, beforeReset: false }; return out; }
  const hitsAt = Math.round(now + ((100 - session.pct) / ratePerHour) * HOUR);
  out.projection = { ratePerHour, hitsAt, beforeReset: hitsAt < session.resetsAt };
  return out;
}

async function mtime(path: string): Promise<number | undefined> {
  try { return (await stat(path)).mtimeMs; } catch { return undefined; }
}

function parseLatest(text: string): RawLatest | undefined {
  try {
    const j = JSON.parse(text) as RawLatest;
    const ok = (w: UsageWindow | undefined) => !!w && Number.isFinite(w.pct) && Number.isFinite(w.resetsAt);
    return Number.isFinite(j?.at) && ok(j.fiveHour) && ok(j.sevenDay) ? j : undefined;
  } catch { return undefined; }
}

function parseSamples(text: string): Sample[] {
  const out: Sample[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const p = JSON.parse(line) as Sample;
      if (Number.isFinite(p.at) && Number.isFinite(p.five)) out.push(p);
    } catch { /* skip a torn line */ }
  }
  return out;
}

export function createLimitsReader(dir: string): { read(now: number): Promise<UsageLimits | undefined> } {
  let latestM: number | undefined, samplesM: number | undefined;
  let latest: RawLatest | undefined;
  let samples: Sample[] = [];
  return {
    async read(now) {
      const lm = await mtime(join(dir, 'latest.json'));
      if (lm === undefined) { latestM = undefined; latest = undefined; return undefined; }
      if (lm !== latestM) {
        latestM = lm;
        try { latest = parseLatest(await readFile(join(dir, 'latest.json'), 'utf8')); } catch { latest = undefined; }
      }
      if (!latest) return undefined;
      const sm = await mtime(join(dir, 'samples.jsonl'));
      if (sm !== samplesM) {
        samplesM = sm;
        try { samples = sm === undefined ? [] : parseSamples(await readFile(join(dir, 'samples.jsonl'), 'utf8')); } catch { samples = []; }
      }
      return computeLimits(latest, samples, now);
    },
  };
}
