import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseRateLimits, formatStatusLine, writeUsage, dataDir } from '../../scripts/statusline.mjs';

const SCRIPT = resolve(__dirname, '../../scripts/statusline.mjs');
const SETUP = resolve(__dirname, '../../scripts/statusline-setup.mjs');
const RESET5 = 1796400000;
const RESET7 = 1796900000;
const snake = { rate_limits: { five_hour: { used_percentage: 64, resets_at: RESET5 }, seven_day: { used_percentage: 18, resets_at: RESET7 } } };
const expected = { fiveHour: { pct: 64, resetsAt: RESET5 * 1000 }, sevenDay: { pct: 18, resetsAt: RESET7 * 1000 } };

let tmp: string;
beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), 'statusline-')); });
afterEach(() => { try { chmodSync(tmp, 0o700); } catch { /* ignore */ } rmSync(tmp, { recursive: true, force: true }); });

describe('parseRateLimits', () => {
  it('reads snake_case with seconds', () => {
    expect(parseRateLimits(snake)).toEqual(expected);
  });
  it('reads camelCase with milliseconds', () => {
    const camel = { rateLimits: { fiveHour: { usedPercentage: 64, resetsAt: RESET5 * 1000 }, sevenDay: { usedPercentage: 18, resetsAt: RESET7 * 1000 } } };
    expect(parseRateLimits(camel)).toEqual(expected);
    expect(parseRateLimits({ rate_limits: camel.rateLimits })).toEqual(expected);
  });
  it('reads an ISO string', () => {
    const iso = { rate_limits: { five_hour: { used_percentage: 64, resets_at: new Date(RESET5 * 1000).toISOString() }, seven_day: { used_percentage: 18, resets_at: RESET7 } } };
    expect(parseRateLimits(iso)).toEqual(expected);
  });
  it('returns undefined when a window or the input is missing or invalid', () => {
    expect(parseRateLimits({ rate_limits: { five_hour: snake.rate_limits.five_hour } })).toBeUndefined();
    expect(parseRateLimits(null)).toBeUndefined();
    expect(parseRateLimits('x')).toBeUndefined();
    expect(parseRateLimits({})).toBeUndefined();
  });
});

describe('formatStatusLine', () => {
  const l = parseRateLimits(snake)!;
  it('shows hours and minutes', () => {
    expect(formatStatusLine(l, l.fiveHour.resetsAt - 72 * 60000)).toBe('⏱ 64 % ↻1h12m · v 18 %');
  });
  it('shows only minutes under an hour', () => {
    expect(formatStatusLine(l, l.fiveHour.resetsAt - 5 * 60000)).toBe('⏱ 64 % ↻5m · v 18 %');
  });
  it('is empty without data', () => {
    expect(formatStatusLine(undefined, 0)).toBe('');
  });
});

describe('writeUsage', () => {
  const l = parseRateLimits(snake)!;
  it('writes latest.json atomically and dedupes samples on unchanged percent', () => {
    const dir = join(tmp, 'usage');
    writeUsage(dir, l, 1000);
    expect(JSON.parse(readFileSync(join(dir, 'latest.json'), 'utf8'))).toEqual({ at: 1000, ...expected });
    writeUsage(dir, l, 2000);
    expect(readFileSync(join(dir, 'samples.jsonl'), 'utf8').trim().split('\n')).toHaveLength(1);
    writeUsage(dir, { ...l, fiveHour: { ...l.fiveHour, pct: 65 } }, 3000);
    const rows = readFileSync(join(dir, 'samples.jsonl'), 'utf8').trim().split('\n').map((r) => JSON.parse(r));
    expect(rows).toEqual([{ at: 1000, five: 64, seven: 18 }, { at: 3000, five: 65, seven: 18 }]);
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });
  it('prunes rows older than 8 days once the file exceeds 256 KB', () => {
    const dir = join(tmp, 'usage');
    const now = 100 * 86400000;
    writeUsage(dir, l, now);
    const old = JSON.stringify({ at: now - 9 * 86400000, five: 1, seven: 1 });
    const fresh = JSON.stringify({ at: now - 86400000, five: 2, seven: 2 });
    const pad = Array.from({ length: 8000 }, () => old).join('\n');
    writeFileSync(join(dir, 'samples.jsonl'), `${pad}\n${fresh}\n`);
    writeUsage(dir, { ...l, fiveHour: { ...l.fiveHour, pct: 70 } }, now);
    const rows = readFileSync(join(dir, 'samples.jsonl'), 'utf8').trim().split('\n').map((r) => JSON.parse(r));
    expect(rows).toEqual([{ at: now - 86400000, five: 2, seven: 2 }, { at: now, five: 70, seven: 18 }]);
  });
});

describe('dataDir', () => {
  it('defaults under Application Support and honours the override', () => {
    expect(dataDir({}, '/Users/x')).toBe('/Users/x/Library/Application Support/ai-monitor/usage');
    expect(dataDir({ AI_MONITOR_DATA_DIR: '/tmp/u' }, '/Users/x')).toBe('/tmp/u');
  });
  it('throws for a path under ~/.claude', () => {
    expect(() => dataDir({ AI_MONITOR_DATA_DIR: '/Users/x/.claude/u' }, '/Users/x')).toThrow();
  });
});

describe('running the script', () => {
  const run = (input: string, env: Record<string, string>) =>
    spawnSync(process.execPath, [SCRIPT], { input, env: { ...env }, encoding: 'utf8' });

  it('prints the line, saves latest.json and exits 0 quickly', () => {
    const dir = join(tmp, 'd');
    const t0 = Date.now();
    const r = run(JSON.stringify(snake), { AI_MONITOR_DATA_DIR: dir });
    expect(Date.now() - t0).toBeLessThan(300);
    expect(r.status).toBe(0);
    expect(r.stdout.startsWith('⏱ 64 %')).toBe(true);
    expect(existsSync(join(dir, 'latest.json'))).toBe(true);
  });
  it('exits 0 with no output and no file on empty input', () => {
    const dir = join(tmp, 'd');
    const r = run('', { AI_MONITOR_DATA_DIR: dir });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    expect(existsSync(dir)).toBe(false);
  });
  it('exits 0 on invalid JSON', () => {
    expect(run('{nope', { AI_MONITOR_DATA_DIR: join(tmp, 'd') }).status).toBe(0);
  });
  it('exits 0 when the directory is not writable', () => {
    chmodSync(tmp, 0o500);
    const r = run(JSON.stringify(snake), { AI_MONITOR_DATA_DIR: join(tmp, 'sub') });
    expect(r.status).toBe(0);
  });
  it('debug flag writes key paths without values', () => {
    const dir = join(tmp, 'd');
    const r = run(JSON.stringify(snake), { AI_MONITOR_DATA_DIR: dir, AI_MONITOR_STATUSLINE_DEBUG_KEYS: '1' });
    expect(r.status).toBe(0);
    const text = readFileSync(join(dir, 'stdin-keys.json'), 'utf8');
    expect(JSON.parse(text)).toContain('rate_limits.five_hour.used_percentage');
    expect(text).not.toContain('64');
  });
});

describe('statusline-setup', () => {
  const setup = (settings: object | undefined) => {
    const file = join(tmp, 'settings.json');
    if (settings) writeFileSync(file, JSON.stringify(settings));
    return spawnSync(process.execPath, [SETUP, `--settings=${file}`], { encoding: 'utf8' });
  };
  it('prints the snippet with statusline.mjs and the node path', () => {
    const r = setup({ model: 'x' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('statusline.mjs');
    expect(r.stdout).toContain(process.execPath);
    expect(r.stdout).toContain('"statusLine"');
    expect(r.stdout).toContain('\n!');
  });
  it('warns instead of printing the snippet when a statusLine already exists, and never writes', () => {
    const r = setup({ statusLine: { type: 'command', command: 'x' } });
    expect(r.stdout).toContain('Varning');
    expect(r.stdout).not.toContain('\n!');
    expect(JSON.parse(readFileSync(join(tmp, 'settings.json'), 'utf8'))).toEqual({ statusLine: { type: 'command', command: 'x' } });
  });
});
