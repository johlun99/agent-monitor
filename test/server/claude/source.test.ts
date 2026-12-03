import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClaudeCodeSource } from '../../../src/server/sources/claude/index.js';
import type { Agent } from '../../../src/shared/model.js';

const HOME = fileURLToPath(new URL('../../fixtures/claude-home', import.meta.url));
const NOW = Date.parse('2026-12-02T12:00:00Z');
const ALIVE = new Set([1001, 1002, 1003, 1004, 1005, 1006, 1007, 1009, 1010]);
const SUBS = path.join(HOME, 'projects', '-Users-x-work-shop-api--claude-worktrees-c', 's-wt', 'subagents');

const makeSource = () => createClaudeCodeSource({ home: HOME, now: () => NOW, isAlive: (pid) => ALIVE.has(pid) });
const byId = (agents: Agent[]) => new Map(agents.map((a) => [a.id, a]));

beforeAll(async () => {
  const recent = new Date(NOW - 30_000);
  const old = new Date(NOW - 60 * 60_000);
  await fsp.utimes(path.join(SUBS, 'agent-a1.jsonl'), recent, recent);
  await fsp.utimes(path.join(SUBS, 'agent-a2.jsonl'), recent, recent);
  await fsp.utimes(path.join(SUBS, 'agent-a3.jsonl'), old, old);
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
      'job-active-sess', 'job-ask-sess', 'job-fresh-sess', 'job-old-sess',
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
