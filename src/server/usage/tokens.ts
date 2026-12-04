import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { projectName } from '../sources/claude/paths.js';

export interface UsageLine { id: string; at: number; tokens: number; cwd?: string; sidechain: boolean }
/** Structurally equal to the shared UsageBucket type; kept local so this module has no model dependency. */
export interface TokenBucket { at: number; byProject: Record<string, number> }

export interface TokenTracker {
  /** One slice of work, bounded by `budgetMs`; resumes where it stopped on the next call. */
  step(): Promise<void>;
  /** Tokens per minute per session (average over the last 2 minute-buckets, rounded to 100); only values above 0. */
  perSession(now: number): Map<string, number>;
  /** Tokens per project in `count` buckets of `bucketMs`, oldest first; `at` is the bucket start. */
  buckets(now: number, bucketMs: number, count: number): TokenBucket[];
  /** Tokens per minute over all sessions, same averaging as `perSession`. */
  nowPerMin(now: number): number;
}

const BLOCK = 262_144;
const MINUTE = 60_000;
const NEWLINE = 0x0a;
const OTHER_PROJECT = 'övriga';
const DEFAULT_WINDOW_MS = 5 * 60 * 60 * 1000;
const DEFAULT_BUDGET_MS = 200;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/**
 * An assistant line with `message.id` and `message.usage`. Tokens are input + output + cache creation
 * (cache reads are deliberately left out). Anything else, broken JSON or a bad timestamp gives undefined.
 */
export function parseUsageLine(line: string): UsageLine | undefined {
  if (!line.includes('"usage"')) return undefined; // cheap pre-check: skip parsing lines that cannot match
  let v: unknown;
  try { v = JSON.parse(line); } catch { return undefined; }
  if (!isObj(v) || v.type !== 'assistant' || !isObj(v.message)) return undefined;
  const { id, usage } = v.message;
  if (typeof id !== 'string' || id === '' || !isObj(usage)) return undefined;
  const at = typeof v.timestamp === 'string' ? Date.parse(v.timestamp) : NaN;
  if (!Number.isFinite(at)) return undefined;
  const tokens = count(usage.input_tokens) + count(usage.output_tokens) + count(usage.cache_creation_input_tokens);
  return {
    id,
    at,
    tokens,
    cwd: typeof v.cwd === 'string' && v.cwd !== '' ? v.cwd : undefined,
    sidechain: v.isSidechain === true,
  };
}

interface Back { end: number; carry: Buffer; tailOpen: boolean }
interface FileState {
  session: string;
  /** Subagent transcripts are counted in full; sidechain lines in a parent's own file are not. */
  sub: boolean;
  initSize: number;
  /** Initial backward scan; undefined once done. Reads [0, end) in blocks. */
  back?: Back;
  /** Forward position: every byte before it has been handled. */
  offset: number;
  pending: Buffer;
  /** Size and mtime at the last step that left nothing to read; equal values mean the file can be skipped. */
  settled?: { size: number; mtimeMs: number };
}
interface SessionData { minutes: Map<number, number>; seen: Map<string, number> }
interface Found { path: string; session: string; sub: boolean; size: number; mtimeMs: number }

const minuteOf = (at: number): number => Math.floor(at / MINUTE) * MINUTE;
const round100 = (n: number): number => Math.round(n / 100) * 100;

export function createTokenTracker(o: {
  projectsDir: string;
  now?: () => number;
  windowMs?: number;
  budgetMs?: number;
}): TokenTracker {
  const now = o.now ?? Date.now;
  const windowMs = o.windowMs ?? DEFAULT_WINDOW_MS;
  const budgetMs = o.budgetMs ?? DEFAULT_BUDGET_MS;
  const files = new Map<string, FileState>();
  const sessions = new Map<string, SessionData>();
  const projects = new Map<string, Map<number, number>>();
  /** Directory listings, re-read only when the directory's own mtime changed. */
  const listings = new Map<string, { mtimeMs: number; entries: Dirent[] }>();
  let running: Promise<void> | undefined;

  function add(session: string, line: UsageLine): void {
    let s = sessions.get(session);
    if (!s) { s = { minutes: new Map(), seen: new Map() }; sessions.set(session, s); }
    if (s.seen.has(line.id)) return;
    s.seen.set(line.id, line.at);
    const minute = minuteOf(line.at);
    s.minutes.set(minute, (s.minutes.get(minute) ?? 0) + line.tokens);
    const project = line.cwd ? projectName(line.cwd) : OTHER_PROJECT;
    let p = projects.get(project);
    if (!p) { p = new Map(); projects.set(project, p); }
    p.set(minute, (p.get(minute) ?? 0) + line.tokens);
  }

  /** Drops everything older than the window: minute sums, dedup ids and emptied sessions/projects. */
  function prune(cutoff: number): void {
    const firstMinute = minuteOf(cutoff);
    for (const [id, s] of sessions) {
      for (const k of s.minutes.keys()) if (k < firstMinute) s.minutes.delete(k);
      for (const [mid, at] of s.seen) if (at < cutoff) s.seen.delete(mid);
      if (s.minutes.size === 0 && s.seen.size === 0) sessions.delete(id);
    }
    for (const [name, p] of projects) {
      for (const k of p.keys()) if (k < firstMinute) p.delete(k);
      if (p.size === 0) projects.delete(name);
    }
  }

  async function discover(cutoff: number): Promise<Found[]> {
    const out: Found[] = [];
    const visited = new Set<string>();
    const list = async (dir: string): Promise<Dirent[]> => {
      try {
        const { mtimeMs } = await fs.stat(dir);
        visited.add(dir);
        const hit = listings.get(dir);
        if (hit && hit.mtimeMs === mtimeMs) return hit.entries;
        const entries = await fs.readdir(dir, { withFileTypes: true });
        listings.set(dir, { mtimeMs, entries });
        return entries;
      } catch {
        listings.delete(dir);
        return [];
      }
    };
    const consider = async (p: string, session: string, sub: boolean) => {
      try {
        const st = await fs.stat(p);
        if (st.mtimeMs > cutoff) out.push({ path: p, session, sub, size: st.size, mtimeMs: st.mtimeMs });
      } catch { /* vanished between readdir and stat */ }
    };
    for (const proj of await list(o.projectsDir)) {
      if (!proj.isDirectory()) continue;
      const projDir = path.join(o.projectsDir, proj.name);
      for (const e of await list(projDir)) {
        if (e.isFile() && e.name.endsWith('.jsonl')) {
          await consider(path.join(projDir, e.name), e.name.slice(0, -'.jsonl'.length), false);
        } else if (e.isDirectory()) {
          const subDir = path.join(projDir, e.name, 'subagents');
          for (const a of await list(subDir)) {
            if (a.isFile() && a.name.startsWith('agent-') && a.name.endsWith('.jsonl')) {
              await consider(path.join(subDir, a.name), e.name, true);
            }
          }
        }
      }
    }
    for (const d of listings.keys()) if (!visited.has(d)) listings.delete(d);
    return out.sort((a, b) => b.mtimeMs - a.mtimeMs); // freshest first
  }

  async function readAt(handle: fs.FileHandle, position: number, length: number): Promise<Buffer> {
    const buf = Buffer.alloc(length);
    let got = 0;
    while (got < length) {
      const { bytesRead } = await handle.read(buf, got, length - got, position + got);
      if (bytesRead === 0) break;
      got += bytesRead;
    }
    return got === length ? buf : buf.subarray(0, got);
  }

  const lineStrings = (b: Buffer): string[] =>
    b.length === 0 ? [] : b.toString('utf8').split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));

  const accept = (f: FileState, l: UsageLine, cutoff: number): boolean =>
    l.at >= cutoff && (f.sub || !l.sidechain);

  /** One 256 KB block backwards. Returns true when the backward scan is finished. */
  async function backBlock(handle: fs.FileHandle, f: FileState, b: Back, cutoff: number): Promise<boolean> {
    const start = Math.max(0, b.end - BLOCK);
    const block = await readAt(handle, start, b.end - start);
    // data is the contiguous byte range [start, start + data.length)
    let data = b.carry.length > 0 ? Buffer.concat([block, b.carry]) : block;
    if (b.tailOpen) {
      // The file may end in a half-written line; that part belongs to the forward reader.
      const last = data.lastIndexOf(NEWLINE);
      if (last === -1) {
        if (start > 0) { b.carry = data; b.end = start; return false; }
        f.offset = 0;
        data = Buffer.alloc(0);
      } else {
        f.offset = start + last + 1;
        data = data.subarray(0, last + 1);
      }
      b.tailOpen = false;
    }
    let complete = data;
    if (start > 0) {
      // The first line may start in an earlier block: keep it as carry.
      const nl = data.indexOf(NEWLINE);
      if (nl === -1) { b.carry = data; b.end = start; return false; }
      b.carry = data.subarray(0, nl);
      complete = data.subarray(nl + 1);
    } else {
      b.carry = Buffer.alloc(0);
    }
    const lines = lineStrings(complete);
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = parseUsageLine(lines[i]!);
      if (!l) continue;
      if (l.at < cutoff) return true; // older than the window: nothing further back is needed
      if (accept(f, l, cutoff)) add(f.session, l);
    }
    b.end = start;
    return start === 0;
  }

  /** Returns true when the time budget is used up. */
  async function work(file: Found, cutoff: number, deadline: number): Promise<boolean> {
    let handle: fs.FileHandle;
    try { handle = await fs.open(file.path, 'r'); } catch { files.delete(file.path); return false; }
    try {
      const { size } = await handle.stat();
      let f = files.get(file.path);
      if (f && size < (f.back ? f.initSize : f.offset)) f = undefined; // truncated or replaced: start over
      if (!f) {
        f = {
          session: file.session,
          sub: file.sub,
          initSize: size,
          back: { end: size, carry: Buffer.alloc(0), tailOpen: true },
          offset: size,
          pending: Buffer.alloc(0),
        };
        if (size === 0) f.back = undefined;
        files.set(file.path, f);
      }
      while (f.back) {
        if (await backBlock(handle, f, f.back, cutoff)) f.back = undefined;
        if (now() >= deadline) return true;
      }
      while (f.offset < size) {
        const length = Math.min(BLOCK, size - f.offset);
        const chunk = await readAt(handle, f.offset, length);
        if (chunk.length === 0) break;
        f.offset += chunk.length;
        const data = f.pending.length > 0 ? Buffer.concat([f.pending, chunk]) : chunk;
        const last = data.lastIndexOf(NEWLINE);
        f.pending = last === -1 ? data : Buffer.from(data.subarray(last + 1));
        for (const text of lineStrings(last === -1 ? Buffer.alloc(0) : data.subarray(0, last))) {
          const l = parseUsageLine(text);
          if (l && accept(f, l, cutoff)) add(f.session, l);
        }
        if (now() >= deadline) return true;
      }
      f.settled = { size: file.size, mtimeMs: file.mtimeMs };
      return false;
    } finally {
      await handle.close();
    }
  }

  async function run(): Promise<void> {
    const start = now();
    const deadline = start + budgetMs;
    const cutoff = start - windowMs;
    prune(cutoff);
    const found = await discover(cutoff);
    const live = new Set(found.map((x) => x.path));
    for (const p of files.keys()) if (!live.has(p)) files.delete(p);
    for (const file of found) {
      const known = files.get(file.path);
      if (known && !known.back && known.settled?.size === file.size && known.settled.mtimeMs === file.mtimeMs) continue;
      try {
        if (await work(file, cutoff, deadline)) return;
      } catch {
        // One unreadable file (EIO, EACCES, a race with deletion) must not stall the files after it.
        // Its state is dropped; a later scan starts over and the dedup set keeps it from double counting.
        files.delete(file.path);
      }
    }
  }

  function step(): Promise<void> {
    running ??= run().finally(() => { running = undefined; });
    return running;
  }

  function recentPerMin(now_: number, minutes: Iterable<[number, number]>): number {
    // Sliding 120 s window over minute-buckets: the current and previous bucket in full, and the one before
    // that weighted by what is left of the window (tokens assumed evenly spread within a minute).
    const current = minuteOf(now_);
    const edgeWeight = 1 - (now_ - current) / MINUTE;
    let sum = 0;
    for (const [k, v] of minutes) {
      if (k > now_) continue;
      if (k >= current - MINUTE) sum += v;
      else if (k === current - 2 * MINUTE) sum += v * edgeWeight;
    }
    return round100(sum / 2);
  }

  return {
    step,
    perSession(now_) {
      const out = new Map<string, number>();
      for (const [id, s] of sessions) {
        const v = recentPerMin(now_, s.minutes);
        if (v > 0) out.set(id, v);
      }
      return out;
    },
    buckets(now_, bucketMs, n) {
      const first = Math.floor(now_ / bucketMs) * bucketMs - (n - 1) * bucketMs;
      // A Map per bucket: a project named "constructor" or "__proto__" must not hit Object.prototype.
      const acc: Map<string, number>[] = Array.from({ length: n }, () => new Map());
      for (const [name, minutes] of projects) {
        for (const [k, v] of minutes) {
          const i = Math.floor((k - first) / bucketMs);
          if (i < 0 || i >= n || k > now_) continue;
          acc[i]!.set(name, (acc[i]!.get(name) ?? 0) + v);
        }
      }
      return acc.map((m, i): TokenBucket => ({ at: first + i * bucketMs, byProject: Object.fromEntries(m) }));
    },
    nowPerMin(now_) {
      const all = new Map<number, number>();
      for (const s of sessions.values()) for (const [k, v] of s.minutes) all.set(k, (all.get(k) ?? 0) + v);
      return recentPerMin(now_, all);
    },
  };
}
