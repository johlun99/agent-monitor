import { describe, it, expect } from 'vitest';
import { deriveAgent, type DeriveInput } from '../../../src/server/sources/claude/derive.js';
import type { SessionInfo } from '../../../src/server/sources/claude/sessions.js';
import type { JobInfo } from '../../../src/server/sources/claude/jobs.js';
import type { TranscriptSummary } from '../../../src/server/sources/claude/transcript.js';
import { createTranscriptTracker } from '../../../src/server/sources/claude/transcript.js';
import { PARKED_AFTER_MS } from '../../../src/shared/model.js';

const NOW = Date.parse('2026-12-02T12:00:00Z');
const MIN = 60_000;
const H = 60 * MIN;

const session = (over: Partial<SessionInfo> = {}): SessionInfo => ({
  pid: 100, sessionId: 's1', cwd: '/Users/x/work/shop-api', kind: 'interactive', name: 'shop-api-1',
  nameSource: 'derived', status: 'idle', startedAt: NOW - 2 * H, updatedAt: NOW - 5 * MIN, statusUpdatedAt: NOW - 5 * MIN, ...over,
});
const job = (over: Partial<JobInfo> = {}): JobInfo => ({
  id: 'j1', sessionId: 'js1', cwd: '/Users/x/work/shop-api', name: 'NS - jobb', state: 'blocked', tempo: 'blocked',
  createdAt: NOW - 5 * H, updatedAt: NOW - 2 * H, ...over,
});
const transcript = (over: Partial<TranscriptSummary> = {}): TranscriptSummary => ({ titles: {}, ...over });
const input = (over: Partial<DeriveInput>): DeriveInput => ({ subagents: [], now: NOW, permissionHeuristic: false, ...over });
const derive = (over: Partial<DeriveInput>) => deriveAgent(input(over));

describe('derive: background jobs', () => {
  it('tempo active wins over state blocked → working', () => {
    const a = derive({ session: session({ kind: 'bg', jobId: 'j1', status: 'busy' }), job: job({ tempo: 'active', state: 'blocked', needs: 'x' }) });
    expect(a).toMatchObject({ state: 'working', kind: 'background', hasProcess: true, parked: false, id: 'js1' });
    expect(a?.waitingFor).toBeUndefined();
    expect(a?.waitingSince).toBeUndefined();
  });

  it.each([
    ['needs first', { needs: '**Väntar på dig:** vilken väg\nvill du ta?', needsAskText: 'Fråga?' }, 'Väntar på dig: vilken väg vill du ta?'],
    ['needsAsk.text when needs is missing', { needsAskText: 'Vilken miljö?' }, 'Vilken miljö?'],
    ['fallback text', {}, 'Väntar på dig'],
    ['fallback when needs is blank', { needs: '   ' }, 'Väntar på dig'],
  ] as [string, Partial<JobInfo>, string][])('blocked → waiting with %s', (_l, over, text) => {
    const a = derive({ job: job(over) });
    expect(a).toMatchObject({ state: 'waiting', waitingFor: text, hasProcess: false, kind: 'background' });
  });

  it('state blocked with tempo idle → waiting', () => {
    expect(derive({ job: job({ tempo: 'idle', state: 'blocked' }) })?.state).toBe('waiting');
  });

  it('never uses detail as wait text', () => {
    const j = { ...job(), detail: 'Johans eget svar' } as JobInfo;
    const a = derive({ job: j });
    expect(a?.waitingFor).toBe('Väntar på dig');
    expect(JSON.stringify(a)).not.toContain('Johans eget svar');
  });

  it('done without a process → null', () => {
    expect(derive({ job: job({ state: 'done', tempo: 'idle' }) })).toBeNull();
  });

  it('done with a live process → idle', () => {
    expect(derive({ session: session({ kind: 'bg', jobId: 'j1' }), job: job({ state: 'done', tempo: 'idle' }) })?.state).toBe('idle');
  });

  it('active without a process → null (nothing to wait for, nothing running)', () => {
    expect(derive({ job: job({ tempo: 'active', state: 'working' }) })).toBeNull();
  });

  it('waitingSince is when the current question was asked', () => {
    const a = derive({ job: job({ questionSince: NOW - 3 * 24 * H, updatedAt: NOW - 3 * H }) });
    expect(a?.waitingSince).toBe(NOW - 3 * 24 * H);
    expect(a?.parked).toBe(true);
  });

  it('waitingSince falls back to updatedAt', () => {
    const a = derive({ job: job({ questionSince: undefined, updatedAt: NOW - 2 * H }) });
    expect(a?.waitingSince).toBe(NOW - 2 * H);
    expect(a?.parked).toBe(false);
  });

  it('parked exactly at 8 h (>=)', () => {
    expect(derive({ job: job({ questionSince: NOW - PARKED_AFTER_MS }) })?.parked).toBe(true);
  });

  it('not parked at 7 h 59 min', () => {
    expect(derive({ job: job({ questionSince: NOW - 7 * H - 59 * MIN }) })?.parked).toBe(false);
  });

  it('the parked limit can be configured (parkedAfterMs)', () => {
    const j = job({ questionSince: NOW - 3 * H });
    expect(derive({ job: j })?.parked).toBe(false);
    expect(derive({ job: j, parkedAfterMs: 2 * H })?.parked).toBe(true);
    expect(derive({ job: j, parkedAfterMs: 3.5 * H })?.parked).toBe(false);
  });

  it('waitingSince in the future → parked false', () => {
    const a = derive({ job: job({ questionSince: NOW + H }) });
    expect(a).toMatchObject({ state: 'waiting', parked: false });
  });

  it('a live session\'s cwd wins over the job\'s for project and cwd', () => {
    const a = derive({
      session: session({ kind: 'bg', jobId: 'j1', cwd: '/Users/x/work/status-board/.claude/worktrees/refresh-and-log' }),
      job: job({ state: 'done', tempo: 'idle', cwd: '/Users/x/work' }),
    });
    expect(a).toMatchObject({ project: 'status-board', cwd: '/Users/x/work/status-board/.claude/worktrees/refresh-and-log' });
  });

  it('uses worktree cwd for project', () => {
    const a = derive({ job: job({ cwd: '/Users/x/work/status-board/.claude/worktrees/refresh' }) });
    expect(a).toMatchObject({ project: 'status-board', cwd: '/Users/x/work/status-board/.claude/worktrees/refresh' });
  });
});

describe('derive: interactive sessions', () => {
  it('busy with no pending question → working', () => {
    const a = derive({ session: session({ status: 'busy' }), transcript: transcript() });
    expect(a).toMatchObject({ state: 'working', kind: 'interactive', hasProcess: true, parked: false });
  });

  it('idle with last text ending in ? → waiting with the last sentence', () => {
    const a = derive({
      session: session({ status: 'idle' }),
      transcript: transcript({ lastAssistantText: { text: 'Jag har läst filerna. **Väntar på dig:** vilken väg\nvill du ta?', at: NOW - 30 * MIN } }),
    });
    expect(a).toMatchObject({ state: 'waiting', waitingFor: 'Väntar på dig: vilken väg vill du ta?', waitingSince: NOW - 30 * MIN, parked: false });
  });

  it('idle with last text not ending in ? → idle', () => {
    const a = derive({ session: session({ status: 'idle' }), transcript: transcript({ lastAssistantText: { text: 'Klart.', at: NOW - MIN } }) });
    expect(a?.state).toBe('idle');
    expect(a?.waitingFor).toBeUndefined();
  });

  describe('a question in the transcript (tracker + derive)', () => {
    const ts = (min: number) => new Date(NOW - 60 * MIN + min * MIN).toISOString();
    const line = (o: Record<string, unknown>) => JSON.stringify(o);
    const ask = line({ type: 'assistant', timestamp: ts(0), message: { content: [{ type: 'text', text: 'Ska jag committa?' }] } });
    const turnEnd = (min: number) => line({ type: 'system', subtype: 'turn_duration', timestamp: ts(min) });
    const fromLines = (lines: string[]) => {
      const t = createTranscriptTracker();
      t.ingest(lines);
      return derive({ session: session({ status: 'idle' }), transcript: t.summary() });
    };

    it('question → reply → tool-only turn → idle is NOT waiting', () => {
      const a = fromLines([
        ask, turnEnd(1),
        line({ type: 'user', timestamp: ts(2), message: { content: 'ja' } }),
        line({ type: 'assistant', timestamp: ts(3), message: { content: [{ type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'git commit' } }] } }),
        line({ type: 'user', timestamp: ts(4), message: { content: [{ type: 'tool_result', tool_use_id: 'b', content: 'ok' }] } }),
        turnEnd(5),
      ]);
      expect(a?.state).toBe('idle');
      expect(a?.waitingFor).toBeUndefined();
    });

    it('question as the last conversational message is still waiting', () => {
      const a = fromLines([ask, turnEnd(1)]);
      expect(a).toMatchObject({ state: 'waiting', waitingFor: 'Ska jag committa?', waitingSince: NOW - 60 * MIN });
    });
  });

  it('idle with no transcript → idle', () => {
    expect(derive({ session: session({ status: 'idle' }) })?.state).toBe('idle');
  });

  it('pending AskUserQuestion → waiting with the question', () => {
    const a = derive({
      session: session({ status: 'busy' }),
      transcript: transcript({
        pendingTool: { id: 'q', name: 'AskUserQuestion', input: {}, since: NOW - 10 * MIN },
        pendingQuestion: { text: 'Vilket tema först?', since: NOW - 10 * MIN },
      }),
    });
    expect(a).toMatchObject({ state: 'waiting', waitingFor: 'Vilket tema först?', waitingSince: NOW - 10 * MIN });
  });

  it('busy with a tool pending 10 s and heuristic off → working', () => {
    const a = derive({
      session: session({ status: 'busy' }),
      transcript: transcript({ pendingTool: { id: 'b', name: 'Bash', input: { command: 'npm test' }, since: NOW - 10_000 } }),
      permissionHeuristic: false,
    });
    expect(a?.state).toBe('working');
  });

  it('busy with a tool pending 10 s and heuristic on → waiting (flag, default off)', () => {
    const a = derive({
      session: session({ status: 'busy' }),
      transcript: transcript({ pendingTool: { id: 'b', name: 'Bash', input: { command: 'npm test' }, since: NOW - 10_000 } }),
      permissionHeuristic: true,
    });
    expect(a).toMatchObject({ state: 'waiting', waitingFor: 'Vill köra: Bash npm test' });
  });

  it('heuristic on but tool pending only 3 s → working', () => {
    const a = derive({
      session: session({ status: 'busy' }),
      transcript: transcript({ pendingTool: { id: 'b', name: 'Bash', input: { command: 'npm test' }, since: NOW - 3_000 } }),
      permissionHeuristic: true,
    });
    expect(a?.state).toBe('working');
  });

  it('explicit signal: status waiting + permission prompt → waiting "Vill köra: …"', () => {
    const a = derive({
      session: session({ status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: NOW - 10_000 }),
      transcript: transcript({ pendingTool: { id: 'b', name: 'Bash', input: { command: 'npm test' }, since: NOW - 12_000 } }),
    });
    expect(a).toMatchObject({ state: 'waiting', waitingFor: 'Vill köra: Bash npm test', waitingSince: NOW - 10_000, parked: false });
  });

  it.each([
    ['Edit', { file_path: '/x/pkg/__init__.py' }, 'Vill köra: Edit __init__.py'],
    ['Bash', { command: 'rm *.js foo*.ts' }, 'Vill köra: Bash rm *.js foo*.ts'],
    ['Bash', { command: 'echo `date`  and\n  [x](y)' }, 'Vill köra: Bash echo `date` and [x](y)'],
    ['Bash', { command: 'mysql -uroot -pS3cret shop' }, 'Vill köra: Bash mysql -uroot -p••• shop'],
  ] as [string, Record<string, unknown>, string][])('"Vill köra" keeps the command as written (%s %j), only masked', (name, input, text) => {
    const a = derive({
      session: session({ status: 'waiting', waitingFor: 'permission prompt' }),
      transcript: transcript({ pendingTool: { id: 'b', name, input, since: NOW - 10_000 } }),
    });
    expect(a?.waitingFor).toBe(text);
  });

  it('"Vill köra" is shortened to 140 characters', () => {
    const a = derive({
      session: session({ status: 'waiting', waitingFor: 'permission prompt' }),
      transcript: transcript({ pendingTool: { id: 'b', name: 'mcp__x__' + 'y'.repeat(200), input: {}, since: NOW - 10_000 } }),
    });
    expect(a?.waitingFor).toHaveLength(140);
    expect(a?.waitingFor?.endsWith('…')).toBe(true);
  });

  it('explicit signal without a pending tool → generic permission text', () => {
    const a = derive({ session: session({ status: 'waiting', waitingFor: 'permission prompt' }) });
    expect(a).toMatchObject({ state: 'waiting', waitingFor: 'Väntar på behörighet' });
  });

  it('status waiting for other input → "Väntar på dig"', () => {
    const a = derive({ session: session({ status: 'waiting', waitingFor: 'input needed' }) });
    expect(a).toMatchObject({ state: 'waiting', waitingFor: 'Väntar på dig' });
  });

  it('status waiting for "dialog open" is not a wait', () => {
    expect(derive({ session: session({ status: 'waiting', waitingFor: 'dialog open' }) })?.state).toBe('idle');
  });

  it('status shell → idle', () => {
    expect(derive({ session: session({ status: 'shell' }) })?.state).toBe('idle');
  });

  it('interactive waiting ≥ 8 h is parked', () => {
    const a = derive({
      session: session({ status: 'idle' }),
      transcript: transcript({ lastAssistantText: { text: 'Ska jag fortsätta?', at: NOW - 9 * H } }),
    });
    expect(a).toMatchObject({ state: 'waiting', parked: true });
  });

  it('bg session without a job file uses the session rules but stays background', () => {
    const a = derive({ session: session({ kind: 'bg', jobId: 'gone', status: 'busy' }) });
    expect(a).toMatchObject({ state: 'working', kind: 'background' });
  });

  it('no session and no job → null', () => {
    expect(derive({})).toBeNull();
  });
});

describe('derive: fields', () => {
  it('activity comes from the last tool', () => {
    const a = derive({
      session: session({ status: 'busy' }),
      transcript: transcript({ lastTool: { id: 'e', name: 'Edit', input: { file_path: '/a/Sync.php' }, at: NOW - 5_000 }, lastEventAt: NOW - 4_000 }),
    });
    expect(a?.activity).toEqual({ tool: 'Edit', target: 'Sync.php', at: NOW - 5_000 });
    expect(a?.lastActivityAt).toBe(NOW - 4_000);
  });

  it('activity shows MCP tools as "<Server> · <tool>"', () => {
    const a = derive({
      session: session({ status: 'busy' }),
      transcript: transcript({ lastTool: { id: 'm', name: 'mcp__claude_ai_Asana__get_task', input: { task_id: '1' }, at: NOW - 5_000 } }),
    });
    expect(a?.activity).toEqual({ tool: 'Asana · get_task', at: NOW - 5_000 });
  });

  it('project strips the worktree suffix, startedAt comes from the session', () => {
    const a = derive({ session: session({ cwd: '/Users/x/work/shop-api/.claude/worktrees/c', startedAt: NOW - H }) });
    expect(a).toMatchObject({ project: 'shop-api', cwd: '/Users/x/work/shop-api/.claude/worktrees/c', startedAt: NOW - H, source: 'claude-code' });
  });

  it('passes sub-agents through', () => {
    const subs = [{ id: 'agent-a', description: 'd', active: true }];
    expect(derive({ session: session(), subagents: subs })?.subagents).toEqual(subs);
  });
});

describe('derive: name order (spec 7.2)', () => {
  const titles = { custom: 'Custom', ai: 'AI-titel', agent: 'Agentnamn' };
  it.each([
    ['session name from user', { s: { name: 'Användarnamn', nameSource: 'user' }, t: titles, j: true }, 'Användarnamn'],
    ['session name from peer', { s: { name: 'Peernamn', nameSource: 'peer' }, t: titles, j: true }, 'Peernamn'],
    ['custom-title over a derived name', { s: { name: 'shop-api-1', nameSource: 'derived' }, t: titles, j: true }, 'Custom'],
    ['agent-name after custom-title', { s: { name: 'shop-api-1', nameSource: 'derived' }, t: { ai: 'AI-titel', agent: 'Agentnamn' }, j: true }, 'Agentnamn'],
    ['ai-title next', { s: { name: 'shop-api-1', nameSource: 'derived' }, t: { ai: 'AI-titel' }, j: true }, 'AI-titel'],
    ['job name next', { s: { name: 'shop-api-1', nameSource: 'derived' }, t: {}, j: true }, 'NS - jobb'],
    ['derived session name next', { s: { name: 'shop-api-1', nameSource: 'derived' }, t: {}, j: false }, 'shop-api-1'],
    ['project last', { s: { name: undefined, nameSource: undefined }, t: {}, j: false }, 'shop-api'],
  ] as [string, { s: Partial<SessionInfo>; t: TranscriptSummary['titles']; j: boolean }, string][])('%s', (_l, c, expected) => {
    const a = derive({
      session: session({ ...c.s, kind: c.j ? 'bg' : 'interactive', jobId: c.j ? 'j1' : undefined, status: 'busy' }),
      job: c.j ? job({ tempo: 'active' }) : undefined,
      transcript: transcript({ titles: c.t }),
    });
    expect(a?.name).toBe(expected);
  });
});
