// Claude Code statusLine command: reads the session JSON on stdin, saves the 5 h / weekly rate limits for the
// ai-monitor usage view, and prints a short status line. Runs on every refresh, so it must never throw, always
// exit 0 and stay fast. Synchronous fs only and no Node 22-only APIs (Claude Code may run it under Node 18).
// Writes only under the data dir (default ~/Library/Application Support/ai-monitor/usage), never under ~/.claude.
// AI_MONITOR_STATUSLINE_DEBUG_KEYS=1 also writes stdin-keys.json: the sorted key paths of the input, without values.
import {
  appendFileSync, closeSync, existsSync, mkdirSync, readFileSync, readSync, renameSync, statSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_STDIN = 1024 * 1024;
const PRUNE_ABOVE = 256 * 1024;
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

export function writeUsage(dir, l, now) {
  mkdirSync(dir, { recursive: true });
  const latest = join(dir, 'latest.json');
  const tmp = `${latest}.tmp`;
  writeFileSync(tmp, JSON.stringify({ at: now, fiveHour: l.fiveHour, sevenDay: l.sevenDay }));
  renameSync(tmp, latest);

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
    const pruned = `${samples}.tmp`;
    writeFileSync(pruned, kept.length ? `${kept.join('\n')}\n` : '');
    renameSync(pruned, samples);
  }
}

export function dataDir(env, home) {
  const dir = resolve(env.AI_MONITOR_DATA_DIR || join(home, 'Library', 'Application Support', 'ai-monitor', 'usage'));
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

function readStdin() {
  const chunks = [];
  let total = 0;
  const buf = Buffer.alloc(65536);
  for (;;) {
    let n;
    try { n = readSync(0, buf, 0, buf.length, null); } catch (e) {
      if (e && e.code === 'EAGAIN') continue;
      break; // EOF on some platforms, or no stdin
    }
    if (n === 0) break;
    chunks.push(Buffer.from(buf.subarray(0, n)));
    total += n;
    if (total >= MAX_STDIN) break;
  }
  return Buffer.concat(chunks).subarray(0, MAX_STDIN).toString('utf8');
}

function main() {
  const raw = readStdin();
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
  try { main(); } catch { /* never fail the statusline */ }
  process.exitCode = 0;
}
