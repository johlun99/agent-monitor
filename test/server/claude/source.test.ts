import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClaudeCodeSource } from '../../../src/server/sources/claude/index.js';
import type { Agent } from '../../../src/shared/model.js';

const HOME = fileURLToPath(new URL('../../fixtures/claude-home', import.meta.url));
const NOW = Date.parse('2026-12-02T12:00:00Z');
const ALIVE = new Set([1001, 1002, 1003, 1004, 1005, 1006, 1007, 1009, 1010, 1011]);
const SUBS = path.join(HOME, 'projects', '-Users-x-work-shop-api--claude-worktrees-c', 's-wt', 'subagents');
const MOVED = path.join(HOME, 'projects', '-Users-x-work-status-board--claude-worktrees-refresh-and-log');

const makeSource = (o: { parkedAfterMs?: number } = {}) =>
  createClaudeCodeSource({ home: HOME, now: () => NOW, isAlive: (pid) => ALIVE.has(pid), ...o });
const byId = (agents: Agent[]) => new Map(agents.map((a) => [a.id, a]));

beforeAll(async () => {
  const recent = new Date(NOW - 30_000);
  const old = new Date(NOW - 60 * 60_000);
  await fsp.utimes(path.join(SUBS, 'agent-a1.jsonl'), recent, recent);
  await fsp.utimes(path.join(SUBS, 'agent-a2.jsonl'), recent, recent);
  await fsp.utimes(path.join(SUBS, 'agent-a3.jsonl'), old, old);
  await fsp.utimes(path.join(MOVED, 'job-moved-sess', 'subagents', 'agent-m1.jsonl'), recent, recent);
});
afterEach(() => vi.restoreAllMocks());

describe('source', () => {
  it('has id and watch paths', () => {
    const src = makeSource();
    expect(src.id).toBe('claude-code');
    expect(src.watchPaths()).toEqual([path.join(HOME, 'sessions'), path.join(HOME, 'jobs'), path.join(HOME, 'projects')]);
  });

  it('returns the right set of agents (spare, dead pid, parkedJobId and done job left out)', async () => {
    const agents = await makeSource().snapshot();
    expect(agents.map((a) => a.id).sort()).toEqual([
      'job-active-sess', 'job-ask-sess', 'job-fresh-sess', 'job-lost-sess', 'job-moved-sess', 'job-old-sess',
      's-ask', 's-busy', 's-idleq', 's-perm', 's-wt',
    ]);
  });

  it('derives states, names and texts from the fixture home', async () => {
    const a = byId(await makeSource().snapshot());
    expect(a.get('s-busy')).toMatchObject({
      state: 'working', name: 'Fixa sync', project: 'shop-api', kind: 'interactive', hasProcess: true,
      activity: { tool: 'Edit', target: 'Sync.php', at: Date.parse('2026-12-02T11:58:10Z') },
    });
    expect(a.get('s-idleq')).toMatchObject({ state: 'waiting', waitingFor: 'Väntar på dig: vilken väg vill du ta?', name: 'Monitor-datakälla', parked: false });
    expect(a.get('s-ask')).toMatchObject({ state: 'waiting', waitingFor: 'Vilket tema först?', name: 'Frågvis' });
    expect(a.get('s-perm')).toMatchObject({ state: 'waiting', waitingFor: 'Vill köra: Bash npm test' });
    expect(a.get('s-wt')).toMatchObject({ state: 'idle', project: 'shop-api', name: 'shop-api-c1' });
    expect(a.get('job-active-sess')).toMatchObject({
      state: 'working', kind: 'background', hasProcess: true, name: 'AI - Monitor', project: 'ai-monitor',
      activity: { tool: 'Grep', target: 'createTailReader' },
    });
    expect(a.get('job-fresh-sess')).toMatchObject({
      state: 'waiting', kind: 'background', hasProcess: false, parked: false, name: 'NS - sitemap',
      waitingFor: 'Väntar på dig: vilken väg vill du ta?', waitingSince: Date.parse('2026-12-02T10:00:00Z'),
    });
    expect(a.get('job-old-sess')).toMatchObject({
      state: 'waiting', parked: true, hasProcess: false, project: 'status-board',
      waitingFor: 'Granska PR:en', waitingSince: Date.parse('2026-11-29T12:00:00Z'),
    });
    expect(a.get('job-ask-sess')).toMatchObject({ state: 'waiting', waitingFor: 'Vilken miljö?', waitingSince: Date.parse('2026-12-02T11:00:00Z'), parked: false });
    for (const agent of a.values()) expect(JSON.stringify(agent)).not.toContain('Johans eget svar');
  });

  it('a live session\'s cwd wins over the job\'s (finished job whose worktreePath is gone)', async () => {
    const a = byId(await makeSource().snapshot()).get('job-moved-sess');
    expect(a).toMatchObject({
      state: 'idle', kind: 'background', hasProcess: true, name: 'Status dashboard',
      project: 'status-board', cwd: '/Users/x/work/status-board/.claude/worktrees/refresh-and-log',
      activity: { tool: 'Bash', target: 'npm run build' },
      subagents: [{ id: 'agent-m1', description: 'Läser loggarna', active: true }],
    });
  });

  it('finds a transcript outside the computed project dir via projects/*/<sessionId>.jsonl, once per session', async () => {
    const projects = path.join(HOME, 'projects');
    const realReaddir = fsp.readdir.bind(fsp);
    const scans: string[] = [];
    vi.spyOn(fsp, 'readdir').mockImplementation(((p: string, ...rest: unknown[]) => {
      if (path.resolve(String(p)) === projects) scans.push(String(p));
      return (realReaddir as (...a: unknown[]) => unknown)(p, ...rest);
    }) as never);
    const src = makeSource();
    const first = byId(await src.snapshot()).get('job-lost-sess');
    expect(first).toMatchObject({ state: 'waiting', project: 'work', waitingFor: 'Vilken länk ska bort?', activity: { tool: 'Read', target: 'menu.liquid' } });
    const scansAfterFirst = scans.length;
    expect(scansAfterFirst).toBeGreaterThan(0);
    const second = byId(await src.snapshot()).get('job-lost-sess');
    expect(second).toEqual(first);
    expect(scans.length).toBe(scansAfterFirst);
  });

  describe('a transcript that appears after the session (a new session writes sessions/<pid>.json first)', () => {
    const line = (o: Record<string, unknown>) => JSON.stringify(o) + '\n';
    const tool = (name: string, input: Record<string, unknown>) => line({
      type: 'assistant', timestamp: '2026-12-02T11:59:00.000Z',
      message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name, input }] },
    });
    async function freshHome() {
      const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'aim-home-'));
      await fsp.mkdir(path.join(home, 'sessions'));
      await fsp.mkdir(path.join(home, 'projects', '-Users-x-work-other'), { recursive: true });
      await fsp.writeFile(path.join(home, 'sessions', '2001.json'), JSON.stringify({
        pid: 2001, sessionId: 's-new', cwd: '/Users/x/work/new', kind: 'interactive', status: 'busy',
        startedAt: NOW - 1000, updatedAt: NOW,
      }));
      return home;
    }
    const fresh = (home: string, clock: { t: number }) =>
      createClaudeCodeSource({ home, now: () => clock.t, isAlive: (pid) => pid === 2001 });

    it('under the computed dir: picked up on the next poll', async () => {
      const home = await freshHome();
      const clock = { t: NOW };
      const src = fresh(home, clock);
      expect(byId(await src.snapshot()).get('s-new')?.activity).toBeUndefined();
      const dir = path.join(home, 'projects', '-Users-x-work-new');
      await fsp.mkdir(dir);
      await fsp.writeFile(path.join(dir, 's-new.jsonl'), line({ type: 'ai-title', aiTitle: 'Ny session' }) + tool('Read', { file_path: '/x/a.ts' }));
      clock.t += 1000;
      expect(byId(await src.snapshot()).get('s-new')).toMatchObject({ name: 'Ny session', activity: { tool: 'Read', target: 'a.ts' } });
      await fsp.rm(home, { recursive: true, force: true });
    });

    it('in another project dir: found within the retry window, with projects/ read at most once per window', async () => {
      const home = await freshHome();
      const projects = path.join(home, 'projects');
      const realReaddir = fsp.readdir.bind(fsp);
      let scans = 0;
      vi.spyOn(fsp, 'readdir').mockImplementation(((p: string, ...rest: unknown[]) => {
        if (path.resolve(String(p)) === projects) scans++;
        return (realReaddir as (...a: unknown[]) => unknown)(p, ...rest);
      }) as never);
      const clock = { t: NOW };
      const src = fresh(home, clock);
      expect(byId(await src.snapshot()).get('s-new')?.activity).toBeUndefined();
      expect(scans).toBe(1);
      await fsp.writeFile(path.join(projects, '-Users-x-work-other', 's-new.jsonl'), tool('Grep', { pattern: 'needle' }));
      for (let i = 0; i < 5; i++) {   // polls inside the window: the "not found" answer is still cached
        clock.t += 1000;
        expect(byId(await src.snapshot()).get('s-new')?.activity).toBeUndefined();
      }
      expect(scans).toBe(1);
      clock.t += 10_000;   // past the window: retried once and found
      expect(byId(await src.snapshot()).get('s-new')?.activity).toMatchObject({ tool: 'Grep', target: 'needle' });
      expect(scans).toBe(2);
      clock.t += 60_000;   // a found dir stays cached
      expect(byId(await src.snapshot()).get('s-new')?.activity).toMatchObject({ tool: 'Grep' });
      expect(scans).toBe(2);
      await fsp.rm(home, { recursive: true, force: true });
    });
  });

  it('passes parkedAfterMs on to derive', async () => {
    expect(byId(await makeSource().snapshot()).get('job-fresh-sess')?.parked).toBe(false);
    expect(byId(await makeSource({ parkedAfterMs: 60 * 60_000 }).snapshot()).get('job-fresh-sess')?.parked).toBe(true);
  });

  it('lists sub-agents changed in the last 2 min (active = not finished)', async () => {
    const a = byId(await makeSource().snapshot());
    expect(a.get('s-wt')?.subagents).toEqual([
      { id: 'agent-a1', description: 'Klar granskning', active: false },
      { id: 'agent-a2', description: 'Söker efter tail-läsare', active: true },
    ]);
    expect(a.get('s-busy')?.subagents).toEqual([]);
  });

  it('skips half-written session file without throwing', async () => {
    const agents = await makeSource().snapshot();
    expect(agents.find((x) => x.id === 's-half')).toBeUndefined();
  });

  it('keeps state between snapshots', async () => {
    const src = makeSource();
    const first = await src.snapshot();
    const second = await src.snapshot();
    expect(second).toEqual(first);
  });

  it('never opens a file ending in .key', async () => {
    const touched: string[] = [];
    const record = (name: 'open' | 'readFile' | 'stat' | 'lstat' | 'opendir' | 'readdir') => {
      const real = (fsp[name] as (...a: unknown[]) => unknown).bind(fsp);
      vi.spyOn(fsp, name).mockImplementation(((...args: unknown[]) => { touched.push(String(args[0])); return real(...args); }) as never);
    };
    for (const n of ['open', 'readFile', 'stat', 'lstat', 'opendir', 'readdir'] as const) record(n);
    await makeSource().snapshot();
    expect(touched.length).toBeGreaterThan(0);
    expect(touched.filter((p) => p.endsWith('.key'))).toEqual([]);
  });

  it('makes no writing fs calls', async () => {
    const writers = ['writeFile', 'appendFile', 'mkdir', 'rm', 'rmdir', 'unlink', 'rename', 'utimes', 'truncate', 'copyFile', 'chmod', 'symlink', 'mkdtemp'] as const;
    const spies = writers.map((n) => vi.spyOn(fsp, n));
    const openFlags: unknown[] = [];
    const realOpen = fsp.open.bind(fsp);
    vi.spyOn(fsp, 'open').mockImplementation(((p: string, flags?: unknown, mode?: unknown) => {
      openFlags.push(flags);
      return realOpen(p, flags as never, mode as never);
    }) as never);
    await makeSource().snapshot();
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    expect(openFlags.length).toBeGreaterThan(0);
    for (const f of openFlags) expect(f === undefined || f === 'r').toBe(true);
  });
});
