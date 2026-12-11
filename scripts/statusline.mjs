// Claude Code statusLine command: reads the session JSON on stdin, saves the 5 h / weekly rate limits for the
// ai-monitor usage view, and prints a short status line. Runs on every refresh, so it must never throw, always
// exit 0 and stay fast. Synchronous fs only and no Node 22-only APIs (Claude Code may run it under Node 18).
// Writes only under the data dir (default ~/Library/Application Support/ai-monitor/usage on macOS, $XDG_DATA_HOME/ai-monitor/usage on Linux), never under ~/.claude.
// AI_MONITOR_STATUSLINE_DEBUG_KEYS=1 also writes stdin-keys.json: the sorted key paths of the input, without values.
import {
  appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appPaths } from './platform.mjs';

const MAX_STDIN = 1024 * 1024;
const PRUNE_ABOVE = 256 * 1024;
const STDIN_DEADLINE_MS = 2000;
const KEEP_MS = 8 * 86400000;

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const pick = (o, ...names) => {
  for (const n of names) if (o[n] !== undefined) return o[n];
  return undefined;
};

function toMs(v) {
  let n;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string') n = /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : Date.parse(v);
  else return undefined;
  if (!Number.isFinite(n)) return undefined;
  return n < 1e12 ? n * 1000 : n; // seconds vs milliseconds
}

function parseWindow(w) {
  if (!isObj(w)) return undefined;
  const pct = pick(w, 'used_percentage', 'usedPercentage');
  const resetsAt = toMs(pick(w, 'resets_at', 'resetsAt'));
  if (typeof pct !== 'number' || !Number.isFinite(pct) || resetsAt === undefined) return undefined;
  return { pct, resetsAt };
}

export function parseRateLimits(input) {
  if (!isObj(input)) return undefined;
  const rl = pick(input, 'rate_limits', 'rateLimits');
  if (!isObj(rl)) return undefined;
  const fiveHour = parseWindow(pick(rl, 'five_hour', 'fiveHour'));
  const sevenDay = parseWindow(pick(rl, 'seven_day', 'sevenDay'));
  return fiveHour && sevenDay ? { fiveHour, sevenDay } : undefined;
}

export function formatStatusLine(l, now) {
  if (!l) return '';
  const mins = Math.max(0, Math.floor((l.fiveHour.resetsAt - now) / 60000));
  const left = mins >= 60 ? `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, '0')}m` : `${mins}m`;
  return `⏱ ${Math.round(l.fiveHour.pct)} % ↻${left} · v ${Math.round(l.sevenDay.pct)} %`;
}

function lastRow(file) {
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  try { return JSON.parse(lines[lines.length - 1]); } catch { return undefined; }
}

// Unique tmp name per process: several Claude sessions refresh in parallel. The tmp file is removed on failure.
function atomicWrite(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text);
    renameSync(tmp, file);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
}

export function writeUsage(dir, l, now) {
  mkdirSync(dir, { recursive: true });
  const latest = join(dir, 'latest.json');
  atomicWrite(latest, JSON.stringify({ at: now, fiveHour: l.fiveHour, sevenDay: l.sevenDay }));

  const samples = join(dir, 'samples.jsonl');
  const five = l.fiveHour.pct;
  const seven = l.sevenDay.pct;
  if (existsSync(samples)) {
    const last = lastRow(samples);
    if (last && last.five === five && last.seven === seven) return;
  }
  appendFileSync(samples, `${JSON.stringify({ at: now, five, seven })}\n`);
  if (statSync(samples).size > PRUNE_ABOVE) {
    const kept = readFileSync(samples, 'utf8').split('\n').filter((line) => {
      try { return JSON.parse(line).at >= now - KEEP_MS; } catch { return false; }
    });
    atomicWrite(samples, kept.length ? `${kept.join('\n')}\n` : '');
  }
}

export function dataDir(env, home, platform = process.platform) {
  const dir = resolve(appPaths({ platform, env, home }).usageDir);
  const claude = join(resolve(home), '.claude');
  if (dir === claude || dir.startsWith(claude + sep)) throw new Error('data dir must not be under ~/.claude');
  return dir;
}

function keyPaths(v, prefix, out) {
  if (isObj(v)) {
    for (const k of Object.keys(v)) keyPaths(v[k], prefix ? `${prefix}.${k}` : k, out);
  } else if (prefix) out.push(prefix);
  return out;
}

// Async read with a deadline: a parent that never closes stdin must not hang the statusline.
function readStdin() {
  return new Promise((done) => {
    const chunks = [];
    let total = 0;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      done(Buffer.concat(chunks).subarray(0, MAX_STDIN).toString('utf8'));
    };
    const timer = setTimeout(finish, STDIN_DEADLINE_MS);
    process.stdin.on('data', (c) => {
      chunks.push(c);
      total += c.length;
      if (total >= MAX_STDIN) finish();
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  });
}

async function main() {
  const raw = await readStdin();
  if (!raw.trim()) return;
  const input = JSON.parse(raw);
  const now = Date.now();
  const dir = dataDir(process.env, homedir());
  const limits = parseRateLimits(input);
  const line = formatStatusLine(limits, now);
  if (line) process.stdout.write(line);
  if (process.env.AI_MONITOR_STATUSLINE_DEBUG_KEYS === '1') {
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'stdin-keys.json'), JSON.stringify(keyPaths(input, '', []).sort(), null, 2));
    } catch { /* ignore */ }
  }
  if (limits) writeUsage(dir, limits, now);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); } catch { /* never fail the statusline */ }
  process.exit(0); // also drops a stdin that was never closed
}
