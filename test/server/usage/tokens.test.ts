import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTokenTracker, parseUsageLine } from '../../../src/server/usage/tokens.js';

const FIXTURE = path.resolve(__dirname, '../../fixtures/usage-home/projects');
const NOW = Date.parse('2026-12-04T12:00:30Z');
const HOUR = 3_600_000;
const SHOP = '/Users/x/work/nordic-shop';

let dir: string;
let clock: number;
const now = () => clock;

beforeEach(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tokens-'));
  clock = NOW;
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fsp.rm(dir, { recursive: true, force: true });
});

interface Rec { id: string; at: number; tokens?: number; cwd?: string; side?: boolean; pad?: number }

/** An assistant line; `tokens` is put in input_tokens, cache reads are always large and must be ignored. */
function assistant(r: Rec): string {
  return JSON.stringify({
    type: 'assistant',
    timestamp: new Date(r.at).toISOString(),
    ...(r.cwd ? { cwd: r.cwd } : {}),
    isSidechain: r.side ?? false,
    message: {
      id: r.id,
      usage: { input_tokens: r.tokens ?? 100, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 50_000 },
      ...(r.pad ? { content: 'x'.repeat(r.pad) } : {}),
    },
  });
}

async function writeSession(session: string, lines: string[], opts: { sub?: string; project?: string } = {}) {
  const base = path.join(dir, opts.project ?? '-Users-x-work-nordic-shop');
  const file = opts.sub ? path.join(base, session, 'subagents', opts.sub) : path.join(base, `${session}.jsonl`);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, lines.map((l) => l + '\n').join(''));
  return file;
}

const total = (t: ReturnType<typeof createTokenTracker>) =>
  t.buckets(NOW, 60_000, 300).reduce((s, b) => s + Object.values(b.byProject).reduce((x, y) => x + y, 0), 0);

describe('parseUsageLine', () => {
  const line = (over: Record<string, unknown> = {}) =>
    JSON.stringify({
      type: 'assistant',
      timestamp: '2026-12-04T11:00:00Z',
      cwd: SHOP,
      isSidechain: false,
      message: {
        id: 'msg_1',
        usage: {
          input_tokens: 1200,
          output_tokens: 300,
          cache_creation_input_tokens: 500,
          cache_read_input_tokens: 90000,
          output_tokens_details: { thinking_tokens: 40 },
        },
      },
      ...over,
    });

  it('sums input, output and cache creation but not cache reads', () => {
    expect(parseUsageLine(line())).toEqual({
      id: 'msg_1', at: Date.parse('2026-12-04T11:00:00Z'), tokens: 2000, cwd: SHOP, sidechain: false,
    });
  });
  it('counts missing usage fields as 0 and reads isSidechain', () => {
    const l = parseUsageLine(line({ isSidechain: true, cwd: undefined, message: { id: 'm', usage: { output_tokens: 7 } } }));
    expect(l).toEqual({ id: 'm', at: Date.parse('2026-12-04T11:00:00Z'), tokens: 7, cwd: undefined, sidechain: true });
  });
  it('returns undefined for other types, broken JSON, bad dates and missing id or usage', () => {
    expect(parseUsageLine(line({ type: 'user' }))).toBeUndefined();
    expect(parseUsageLine('{"type":"assistant","usage":')).toBeUndefined();
    expect(parseUsageLine('not json "usage"')).toBeUndefined();
    expect(parseUsageLine(line({ timestamp: 'yesterday' }))).toBeUndefined();
    expect(parseUsageLine(line({ timestamp: undefined }))).toBeUndefined();
    expect(parseUsageLine(line({ message: { usage: {} } }))).toBeUndefined();
    expect(parseUsageLine(line({ message: { id: 'm' } }))).toBeUndefined();
  });
});

describe('token tracker on the fixture home', () => {
  async function copyFixture() {
    await fsp.cp(FIXTURE, dir, { recursive: true });
    // The fixture has fixed timestamps: make the files look freshly written for the fake clock.
    const touch = async (d: string): Promise<void> => {
      for (const e of await fsp.readdir(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) await touch(p);
        else await fsp.utimes(p, NOW / 1000, NOW / 1000);
      }
    };
    await touch(dir);
  }

  it('dedups ids, skips sidechain lines in the parent, folds subagents into the parent session', async () => {
    await copyFixture();
    const t = createTokenTracker({ projectsDir: dir, now });
    await t.step();
    // sess-a: msg_m1 (2000, counted once) + subagent line (4000); the parent's sidechain line and the old line are out.
    // sess-w: 1000. sess-s: 50 tokens in the last 2 minutes, which rounds to 0, so it is left out.
    expect(t.perSession(NOW)).toEqual(new Map([['sess-a', 3000], ['sess-w', 500]]));
    expect(t.nowPerMin(NOW)).toBe(3500);
  });

  it('groups buckets per project, folds worktrees into the base project and uses "övriga" without a cwd', async () => {
    await copyFixture();
    const t = createTokenTracker({ projectsDir: dir, now });
    await t.step();
    const b = t.buckets(NOW, 300_000, 60);
    expect(b).toHaveLength(60);
    expect(b[59]).toEqual({ at: Date.parse('2026-12-04T12:00:00Z'), byProject: { 'nordic-shop': 5000, 'summer-site': 50 } });
    expect(b[58]).toEqual({ at: Date.parse('2026-12-04T11:55:00Z'), byProject: { 'nordic-shop': 2000, 'övriga': 3000 } });
    expect(b[0]!.at).toBe(Date.parse('2026-12-04T12:00:00Z') - 59 * 300_000);
    // Everything else is empty: the 6 h old line is not counted.
    expect(b.slice(0, 58).every((x) => Object.keys(x.byProject).length === 0)).toBe(true);
  });
});

describe('token tracker windows and files', () => {
  it('counts a window of 6000 tokens as 3000 per minute and leaves out a session below 50', async () => {
    await writeSession('busy', [assistant({ id: 'a', at: NOW - 60_000, tokens: 2500, cwd: SHOP }), assistant({ id: 'b', at: NOW - 10_000, tokens: 3500, cwd: SHOP })]);
    await writeSession('quiet', [assistant({ id: 'c', at: NOW - 10_000, tokens: 40, cwd: SHOP })]);
    const t = createTokenTracker({ projectsDir: dir, now });
    await t.step();
    expect(t.perSession(NOW)).toEqual(new Map([['busy', 3000]]));
  });

  it('counts a repeated message id once, also across a parent file and a subagent file', async () => {
    await writeSession('s1', [assistant({ id: 'dup', at: NOW - 10_000, tokens: 1000, cwd: SHOP }), assistant({ id: 'dup', at: NOW - 10_000, tokens: 1000, cwd: SHOP })]);
    await writeSession('s1', [assistant({ id: 'dup', at: NOW - 10_000, tokens: 1000, cwd: SHOP, side: true })], { sub: 'agent-z.jsonl' });
    const t = createTokenTracker({ projectsDir: dir, now });
    await t.step();
    expect(total(t)).toBe(1000);
  });

  it('ignores files older than the window and lines older than the window', async () => {
    const old = await writeSession('old', [assistant({ id: 'o', at: NOW - 6 * HOUR, tokens: 1000, cwd: SHOP })]);
    await fsp.utimes(old, (NOW - 6 * HOUR) / 1000, (NOW - 6 * HOUR) / 1000);
    await writeSession('mixed', [
      assistant({ id: 'm0', at: NOW - 5 * HOUR - 60_000, tokens: 2000, cwd: SHOP }),
      assistant({ id: 'm1', at: NOW - 4 * HOUR, tokens: 300, cwd: SHOP }),
    ]);
    const t = createTokenTracker({ projectsDir: dir, now });
    await t.step();
    expect(total(t)).toBe(300);
  });

  it('forgets minutes once the window has moved past them', async () => {
    await writeSession('s', [assistant({ id: 'a', at: NOW - 10_000, tokens: 700, cwd: SHOP })]);
    const t = createTokenTracker({ projectsDir: dir, now });
    await t.step();
    expect(total(t)).toBe(700);
    clock = NOW + 6 * HOUR;
    await t.step();
    expect(total(t)).toBe(0); // the bucket range still ends at NOW; nothing may be left in it
    expect(t.perSession(clock)).toEqual(new Map());
  });

  it('picks up a file that appears after the first step, and lines appended to a known file', async () => {
    const f = await writeSession('s1', [assistant({ id: 'a', at: NOW - 10_000, tokens: 100, cwd: SHOP })]);
    const t = createTokenTracker({ projectsDir: dir, now });
    await t.step();
    expect(total(t)).toBe(100);
    await writeSession('s2', [assistant({ id: 'b', at: NOW - 10_000, tokens: 200, cwd: SHOP })]);
    await fsp.appendFile(f, assistant({ id: 'c', at: NOW - 5_000, tokens: 400, cwd: SHOP }) + '\n');
    await t.step();
    expect(total(t)).toBe(700);
    await t.step();
    expect(total(t)).toBe(700); // nothing is counted twice
  });

  it('counts a half-written last line only once it is complete', async () => {
    const whole = assistant({ id: 'a', at: NOW - 10_000, tokens: 100, cwd: SHOP });
    const next = assistant({ id: 'b', at: NOW - 5_000, tokens: 200, cwd: SHOP });
    const cut = Math.floor(next.length / 2);
    const file = path.join(dir, '-Users-x-work-nordic-shop', 's.jsonl');
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, whole + '\n' + next.slice(0, cut)); // the first scan meets the partial line
    const t = createTokenTracker({ projectsDir: dir, now });
    await t.step();
    expect(total(t)).toBe(100);
    await fsp.appendFile(file, next.slice(cut)); // still no newline: not complete yet
    await t.step();
    expect(total(t)).toBe(100);
    await fsp.appendFile(file, '\n');
    await t.step();
    expect(total(t)).toBe(300);
    // A second partial line, now picked up by the forward reader.
    const third = assistant({ id: 'c', at: NOW - 2_000, tokens: 400, cwd: SHOP });
    await fsp.appendFile(file, third.slice(0, 30));
    await t.step();
    expect(total(t)).toBe(300);
    await fsp.appendFile(file, third.slice(30) + '\n');
    await t.step();
    expect(total(t)).toBe(700);
  });

  it('reads lines that are longer than a block, and a file that is one unterminated line', async () => {
    await writeSession('big', [
      assistant({ id: 'a', at: NOW - 30_000, tokens: 10, cwd: SHOP }),
      assistant({ id: 'huge', at: NOW - 20_000, tokens: 20, cwd: SHOP, pad: 700_000 }),
      assistant({ id: 'c', at: NOW - 10_000, tokens: 40, cwd: SHOP }),
    ]);
    const lone = path.join(dir, '-Users-x-work-nordic-shop', 'lone.jsonl');
    await fsp.writeFile(lone, assistant({ id: 'l', at: NOW - 10_000, tokens: 800, cwd: SHOP, pad: 600_000 }));
    const t = createTokenTracker({ projectsDir: dir, now, budgetMs: 10_000 });
    await t.step();
    expect(total(t)).toBe(70); // the unterminated line is not complete
    await fsp.appendFile(lone, '\n');
    await t.step();
    expect(total(t)).toBe(870);
  });
});

describe('token tracker rate window', () => {
  it('shows the same rate early, mid and late in a minute (sliding 120 s window)', async () => {
    const base = Date.parse('2026-12-04T12:10:00Z');
    for (const sec of [1, 30, 59]) {
      const at = base + sec * 1000;
      const root = path.join(dir, `c${sec}`);
      const file = path.join(root, '-Users-x-work-nordic-shop', 's.jsonl');
      await fsp.mkdir(path.dirname(file), { recursive: true });
      // A steady 10 tokens per second = 600 per minute, up to and including `at`.
      const lines: string[] = [];
      for (let i = 0; i <= 400; i++) lines.push(assistant({ id: `m${i}`, at: at - i * 1000, tokens: 10, cwd: SHOP }));
      await fsp.writeFile(file, lines.join('\n') + '\n');
      const t = createTokenTracker({ projectsDir: root, now: () => at });
      await t.step();
      const v = t.perSession(at).get('s') ?? 0;
      expect(Math.abs(v - 600), `perSession at :${sec}`).toBeLessThanOrEqual(100);
      expect(Math.abs(t.nowPerMin(at) - 600), `nowPerMin at :${sec}`).toBeLessThanOrEqual(100);
    }
  });
});

describe('token tracker steady-state work', () => {
  function countFs() {
    const calls = { open: 0, readdir: 0 };
    const realOpen = fsp.open.bind(fsp);
    const realReaddir = fsp.readdir.bind(fsp) as (...a: unknown[]) => Promise<unknown>;
    vi.spyOn(fsp, 'open').mockImplementation(async (...args: Parameters<typeof fsp.open>) => { calls.open++; return realOpen(...args); });
    vi.spyOn(fsp, 'readdir').mockImplementation((async (...args: unknown[]) => { calls.readdir++; return realReaddir(...args); }) as never);
    return calls;
  }

  it('does no opens, reads or re-listing when nothing changed', async () => {
    await writeSession('s1', [assistant({ id: 'a', at: NOW - 10_000, tokens: 100, cwd: SHOP })]);
    await writeSession('s1', [assistant({ id: 'b', at: NOW - 10_000, tokens: 200, cwd: SHOP, side: true })], { sub: 'agent-a.jsonl' });
    await writeSession('s2', [assistant({ id: 'c', at: NOW - 10_000, tokens: 400, cwd: SHOP })], { project: '-Users-x-work-summer-site' });
    const t = createTokenTracker({ projectsDir: dir, now });
    await t.step();
    expect(total(t)).toBe(700);
    const calls = countFs();
    await t.step();
    await t.step();
    expect(calls).toEqual({ open: 0, readdir: 0 });
    expect(total(t)).toBe(700);
  });

  it('still notices new files, new subagent files and appended bytes', async () => {
    const f = await writeSession('s1', [assistant({ id: 'a', at: NOW - 10_000, tokens: 1, cwd: SHOP })]);
    await writeSession('s1', [assistant({ id: 'b', at: NOW - 10_000, tokens: 10, cwd: SHOP, side: true })], { sub: 'agent-a.jsonl' });
    const t = createTokenTracker({ projectsDir: dir, now });
    await t.step();
    await t.step();
    const subDir = path.join(dir, '-Users-x-work-nordic-shop', 's1', 'subagents');
    await fsp.writeFile(path.join(subDir, 'agent-b.jsonl'), assistant({ id: 'c', at: NOW - 5_000, tokens: 100, cwd: SHOP, side: true }) + '\n');
    await writeSession('s9', [assistant({ id: 'd', at: NOW - 5_000, tokens: 1000, cwd: SHOP })], { sub: 'agent-a.jsonl' }); // a new session dir
    await fsp.appendFile(f, assistant({ id: 'e', at: NOW - 5_000, tokens: 10_000, cwd: SHOP }) + '\n');
    await t.step();
    expect(total(t)).toBe(11_111);
  });
});

describe('token tracker failing files', () => {
  it('keeps going when one file cannot be opened', async () => {
    const bad = await writeSession('bad', [assistant({ id: 'x', at: NOW - 10_000, tokens: 5, cwd: SHOP })]);
    await writeSession('good', [assistant({ id: 'y', at: NOW - 10_000, tokens: 70, cwd: SHOP })]);
    await fsp.utimes(bad, (NOW + 5_000) / 1000, (NOW + 5_000) / 1000); // freshest, so it is handled first
    await fsp.chmod(bad, 0o000);
    try {
      const t = createTokenTracker({ projectsDir: dir, now });
      await expect(t.step()).resolves.toBeUndefined();
      expect(total(t)).toBe(70);
    } finally {
      await fsp.chmod(bad, 0o644);
    }
  });

  it('keeps going when reading a file fails halfway', async () => {
    const bad = await writeSession('bad', [assistant({ id: 'x', at: NOW - 10_000, tokens: 5, cwd: SHOP })]);
    await writeSession('good', [assistant({ id: 'y', at: NOW - 10_000, tokens: 70, cwd: SHOP })]);
    await fsp.utimes(bad, (NOW + 5_000) / 1000, (NOW + 5_000) / 1000);
    const realOpen = fsp.open.bind(fsp);
    vi.spyOn(fsp, 'open').mockImplementation(async (...args: Parameters<typeof fsp.open>) => {
      const handle = await realOpen(...args);
      if (String(args[0]).endsWith('bad.jsonl')) {
        (handle as unknown as { read: unknown }).read = async () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }); };
      }
      return handle;
    });
    const t = createTokenTracker({ projectsDir: dir, now });
    await expect(t.step()).resolves.toBeUndefined();
    await expect(t.step()).resolves.toBeUndefined();
    expect(total(t)).toBe(70);
  });
});

describe('token tracker budget', () => {
  it('stops after budgetMs, also in the middle of a file, and still ends on the exact total', async () => {
    // ~3 MB, oldest lines first; the first 10 % are older than the window and must never be counted.
    const lines: string[] = [];
    let expected = 0;
    const n = 5000;
    for (let i = 0; i < n; i++) {
      const old = i < n / 10;
      const at = old ? NOW - 6 * HOUR + i * 1000 : NOW - 4 * HOUR + (i - n / 10) * 2000;
      const tokens = 1 + (i % 9);
      if (!old) expected += tokens;
      lines.push(assistant({ id: `m${i}`, at, tokens, cwd: SHOP, pad: 450 }));
    }
    const content = lines.join('\n') + '\n';
    expect(content.length).toBeGreaterThan(2_800_000);
    const file = path.join(dir, '-Users-x-work-nordic-shop', 'big.jsonl');
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, content);

    // Every block read takes 50 fake milliseconds.
    let reads = 0;
    const realOpen = fsp.open.bind(fsp);
    vi.spyOn(fsp, 'open').mockImplementation(async (...args: Parameters<typeof fsp.open>) => {
      const handle = await realOpen(...args);
      const realRead = handle.read.bind(handle) as (...a: unknown[]) => Promise<{ bytesRead: number }>;
      (handle as unknown as { read: unknown }).read = async (...a: unknown[]) => {
        reads++;
        clock += 50;
        return realRead(...a);
      };
      return handle;
    });

    const t = createTokenTracker({ projectsDir: dir, now, budgetMs: 200 });
    await t.step();
    const afterFirst = total(t);
    expect(reads).toBeLessThanOrEqual(5); // 200 ms / 50 ms, plus the block that crossed the line
    expect(afterFirst).toBeGreaterThan(0);
    expect(afterFirst).toBeLessThan(expected);

    let steps = 1;
    while (total(t) < expected && steps < 60) { await t.step(); steps++; }
    expect(steps).toBeGreaterThan(2);
    expect(total(t)).toBe(expected);
    await t.step();
    expect(total(t)).toBe(expected);
  });

  it('stops scanning backwards at the first line older than the window', async () => {
    const lines: string[] = [];
    for (let i = 0; i < 3000; i++) lines.push(assistant({ id: `old${i}`, at: NOW - 6 * HOUR + i, tokens: 5, cwd: SHOP, pad: 450 }));
    for (let i = 0; i < 50; i++) lines.push(assistant({ id: `new${i}`, at: NOW - 60_000 + i, tokens: 2, cwd: SHOP, pad: 450 }));
    await writeSession('s', lines);
    let bytes = 0;
    const realOpen = fsp.open.bind(fsp);
    vi.spyOn(fsp, 'open').mockImplementation(async (...args: Parameters<typeof fsp.open>) => {
      const handle = await realOpen(...args);
      const realRead = handle.read.bind(handle) as (...a: unknown[]) => Promise<{ bytesRead: number }>;
      (handle as unknown as { read: unknown }).read = async (...a: unknown[]) => {
        const res = await realRead(...a);
        bytes += res.bytesRead;
        return res;
      };
      return handle;
    });
    const t = createTokenTracker({ projectsDir: dir, now, budgetMs: 10_000 });
    await t.step();
    expect(total(t)).toBe(100);
    expect(bytes).toBeLessThanOrEqual(2 * 262_144); // the file is ~1.6 MB; only the recent end is read
  });

  it('does not run two steps at once', async () => {
    await writeSession('s', [assistant({ id: 'a', at: NOW - 10_000, tokens: 100, cwd: SHOP })]);
    const t = createTokenTracker({ projectsDir: dir, now });
    await Promise.all([t.step(), t.step()]);
    expect(total(t)).toBe(100);
  });
});

describe('token tracker project names that collide with Object.prototype', () => {
  it('keeps constructor, toString and __proto__ as numeric own properties', async () => {
    for (const name of ['constructor', 'toString', '__proto__']) {
      await writeSession(`s-${name}`, [
        assistant({ id: `${name}-1`, at: NOW - 30_000, tokens: 700, cwd: `/Users/x/work/${name}` }),
        assistant({ id: `${name}-2`, at: NOW - 20_000, tokens: 300, cwd: `/Users/x/work/${name}` }),
      ], { project: `-Users-x-work-${name}` });
    }
    const t = createTokenTracker({ projectsDir: dir, now });
    await t.step();
    const b = t.buckets(NOW, 300_000, 60);
    const last = JSON.parse(JSON.stringify(b[59])) as { byProject: Record<string, unknown> };
    for (const name of ['constructor', 'toString', '__proto__']) {
      expect(Object.prototype.hasOwnProperty.call(b[59]!.byProject, name)).toBe(true);
      expect(Object.getOwnPropertyDescriptor(b[59]!.byProject, name)?.value).toBe(1000);
      expect(Object.getOwnPropertyDescriptor(last.byProject, name)?.value).toBe(1000);
    }
  });
});
