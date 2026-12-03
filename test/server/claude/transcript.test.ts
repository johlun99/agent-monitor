import { describe, it, expect } from 'vitest';
import { createTranscriptTracker } from '../../../src/server/sources/claude/transcript.js';

const at = (s: string) => Date.parse(s);
const assistant = (ts: string, ...content: unknown[]) =>
  JSON.stringify({ type: 'assistant', timestamp: ts, message: { role: 'assistant', content } });
const user = (ts: string, content: unknown) =>
  JSON.stringify({ type: 'user', timestamp: ts, message: { role: 'user', content } });
const toolUse = (id: string, name: string, input: Record<string, unknown>) => ({ type: 'tool_use', id, name, input });
const toolResult = (id: string) => ({ type: 'tool_result', tool_use_id: id, content: 'ok' });

describe('transcript', () => {
  it('tracks the latest tool_use and its time', () => {
    const t = createTranscriptTracker();
    t.ingest([
      assistant('2026-12-02T11:00:00Z', toolUse('a', 'Read', { file_path: '/x/a.ts' })),
      user('2026-12-02T11:00:01Z', [toolResult('a')]),
      assistant('2026-12-02T11:00:05Z', { type: 'text', text: 'ok' }, toolUse('b', 'Edit', { file_path: '/x/b.ts' })),
    ]);
    const s = t.summary();
    expect(s.lastTool).toEqual({ id: 'b', name: 'Edit', input: { file_path: '/x/b.ts' }, at: at('2026-12-02T11:00:05Z') });
    expect(s.pendingTool).toEqual({ id: 'b', name: 'Edit', input: { file_path: '/x/b.ts' }, since: at('2026-12-02T11:00:05Z') });
    expect(s.lastEventAt).toBe(at('2026-12-02T11:00:05Z'));
  });

  it('clears a pending tool_use on the matching tool_result, across ingests', () => {
    const t = createTranscriptTracker();
    t.ingest([assistant('2026-12-02T11:00:00Z', toolUse('a', 'Bash', { command: 'npm test' }))]);
    expect(t.summary().pendingTool?.id).toBe('a');
    t.ingest([user('2026-12-02T11:00:09Z', [toolResult('other')])]);
    expect(t.summary().pendingTool?.id).toBe('a');
    t.ingest([user('2026-12-02T11:00:10Z', [toolResult('a')])]);
    expect(t.summary().pendingTool).toBeUndefined();
    expect(t.summary().lastTool?.id).toBe('a');
  });

  it('clears pending tools when the turn ends', () => {
    const t = createTranscriptTracker();
    t.ingest([
      assistant('2026-12-02T11:00:00Z', toolUse('a', 'Bash', { command: 'x' })),
      JSON.stringify({ type: 'system', subtype: 'turn_duration', timestamp: '2026-12-02T11:00:30Z' }),
    ]);
    expect(t.summary().pendingTool).toBeUndefined();
  });

  it('pending AskUserQuestion gives the first question text', () => {
    const t = createTranscriptTracker();
    t.ingest([
      assistant('2026-12-02T11:50:00Z', toolUse('q', 'AskUserQuestion', {
        questions: [{ question: 'Vilket tema först?', header: 'T', options: [] }, { question: 'Andra?' }],
      })),
    ]);
    expect(t.summary().pendingQuestion).toEqual({ text: 'Vilket tema först?', since: at('2026-12-02T11:50:00Z') });
    t.ingest([user('2026-12-02T11:51:00Z', [toolResult('q')])]);
    expect(t.summary().pendingQuestion).toBeUndefined();
  });

  it('captures custom-title, ai-title and agent-name (latest wins)', () => {
    const t = createTranscriptTracker();
    t.ingest([
      JSON.stringify({ type: 'ai-title', aiTitle: 'Första', sessionId: 's' }),
      JSON.stringify({ type: 'custom-title', customTitle: 'Mitt namn', sessionId: 's' }),
      JSON.stringify({ type: 'ai-title', aiTitle: 'Andra', sessionId: 's' }),
      JSON.stringify({ type: 'agent-name', agentName: 'Agentnamn', sessionId: 's' }),
    ]);
    expect(t.summary().titles).toEqual({ custom: 'Mitt namn', ai: 'Andra', agent: 'Agentnamn' });
  });

  it('keeps the last assistant text', () => {
    const t = createTranscriptTracker();
    t.ingest([
      assistant('2026-12-02T11:00:00Z', { type: 'text', text: 'Hej.' }),
      assistant('2026-12-02T11:00:02Z', { type: 'thinking', thinking: 'hmm' }),
      assistant('2026-12-02T11:00:03Z', { type: 'text', text: 'Vill du?' }),
    ]);
    expect(t.summary().lastAssistantText).toEqual({ text: 'Vill du?', at: at('2026-12-02T11:00:03Z') });
  });

  it('ignores broken lines and sidechain lines', () => {
    const t = createTranscriptTracker();
    expect(() => t.ingest([
      '{"type":"assistant","timestamp":"2026-',
      'not json at all',
      'null',
      '[]',
      JSON.stringify({ type: 'assistant', isSidechain: true, timestamp: '2026-12-02T11:00:00Z', message: { content: [toolUse('s', 'Bash', { command: 'x' })] } }),
      JSON.stringify({ type: 'assistant', timestamp: '2026-12-02T11:00:00Z', message: { content: 'plain' } }),
      JSON.stringify({ type: 'assistant', timestamp: '2026-12-02T11:00:00Z' }),
      user('2026-12-02T11:00:01Z', 'en prompt'),
    ])).not.toThrow();
    const s = t.summary();
    expect(s.lastTool).toBeUndefined();
    expect(s.pendingTool).toBeUndefined();
    expect(s.titles).toEqual({});
    expect(s.lastEventAt).toBe(at('2026-12-02T11:00:01Z'));
  });

  describe('a human prompt clears the last assistant text', () => {
    const question = assistant('2026-12-02T11:00:00Z', { type: 'text', text: 'Ska jag committa?' });

    it.each([
      ['a string prompt', user('2026-12-02T11:01:00Z', 'ja')],
      ['a text block prompt', user('2026-12-02T11:01:00Z', [{ type: 'text', text: 'ja' }])],
    ])('%s', (_l, reply) => {
      const t = createTranscriptTracker();
      t.ingest([question, reply]);
      expect(t.summary().lastAssistantText).toBeUndefined();
    });

    it.each([
      ['a tool_result', user('2026-12-02T11:01:00Z', [toolResult('a')])],
      ['a meta user line', JSON.stringify({ type: 'user', isMeta: true, timestamp: '2026-12-02T11:01:00Z', message: { role: 'user', content: 'caveat' } })],
      ['a sidechain user line', JSON.stringify({ type: 'user', isSidechain: true, timestamp: '2026-12-02T11:01:00Z', message: { role: 'user', content: 'sub' } })],
      ['a blank prompt', user('2026-12-02T11:01:00Z', '   ')],
    ])('but not %s', (_l, line) => {
      const t = createTranscriptTracker();
      t.ingest([question, line]);
      expect(t.summary().lastAssistantText).toEqual({ text: 'Ska jag committa?', at: at('2026-12-02T11:00:00Z') });
    });

    it('a later assistant text is kept again', () => {
      const t = createTranscriptTracker();
      t.ingest([question, user('2026-12-02T11:01:00Z', 'ja'), assistant('2026-12-02T11:02:00Z', { type: 'text', text: 'Klart?' })]);
      expect(t.summary().lastAssistantText).toEqual({ text: 'Klart?', at: at('2026-12-02T11:02:00Z') });
    });
  });
});
