import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createJobReader } from '../../../src/server/sources/claude/jobs.js';
import { createTailReader } from '../../../src/server/sources/claude/tail.js';

let dir: string;
beforeEach(async () => { dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'jobs-')); });
afterEach(async () => { await fsp.rm(dir, { recursive: true, force: true }); });

type Row = [at: string, state: string, detail?: string];
const row = ([at, state, detail]: Row) => JSON.stringify({ at, state, detail, text: 'lång assistenttext' }) + '\n';

async function writeJob(rows: Row[], state: Record<string, unknown> = {}) {
  await fsp.mkdir(path.join(dir, 'j1'), { recursive: true });
  await fsp.writeFile(path.join(dir, 'j1', 'state.json'), JSON.stringify({
    sessionId: 'js1', cwd: '/Users/x/work/shop-api', state: 'blocked', tempo: 'blocked',
    detail: 'Johans eget svar', updatedAt: '2026-12-02T11:30:00.000Z', ...state,
  }));
  await fsp.writeFile(path.join(dir, 'j1', 'timeline.jsonl'), rows.map(row).join(''));
}
const appendRows = (rows: Row[]) => fsp.appendFile(path.join(dir, 'j1', 'timeline.jsonl'), rows.map(row).join(''));
const t = (s: string) => Date.parse(s);

describe('jobs: questionSince (when the current question was asked)', () => {
  it('identical consecutive blocked rows → the earliest of them', async () => {
    await writeJob([
      ['2026-11-29T10:00:00Z', 'working', 'Bygger'],
      ['2026-11-29T12:00:00Z', 'blocked', 'Vilken väg vill du ta?'],
      ['2026-11-30T12:00:00Z', 'blocked', 'Vilken väg vill du ta?'],
      ['2026-12-02T09:00:00Z', 'blocked', '**Vilken väg**\nvill du  ta?'],
    ]);
    const [job] = await createJobReader(createTailReader()).read(dir);
    expect(job.questionSince).toBe(t('2026-11-29T12:00:00Z'));
  });

  it('a changed text in the run → the first row with the latest text', async () => {
    await writeJob([
      ['2026-11-29T12:00:00Z', 'blocked', 'Vilken väg vill du ta?'],
      ['2026-12-02T07:33:00Z', 'blocked', 'Ska jag öppna en PR?'],
      ['2026-12-02T08:00:00Z', 'blocked', 'Ska jag öppna en PR?'],
    ]);
    const [job] = await createJobReader(createTailReader()).read(dir);
    expect(job.questionSince).toBe(t('2026-12-02T07:33:00Z'));
  });

  it('a Johan-reply row between two question rows → the latest question row', async () => {
    await writeJob([
      ['2026-11-29T12:00:00Z', 'blocked', 'Vilken väg vill du ta?'],
      ['2026-11-30T08:00:00Z', 'blocked', 'Johan: ta väg B'],
      ['2026-11-30T08:05:00Z', 'blocked', 'Vilken väg vill du ta?'],
    ]);
    const [job] = await createJobReader(createTailReader()).read(dir);
    expect(job.questionSince).toBe(t('2026-11-30T08:05:00Z'));
  });

  it('a non-blocked last row → undefined (derive falls back to updatedAt)', async () => {
    await writeJob([
      ['2026-11-29T12:00:00Z', 'blocked', 'Vilken väg vill du ta?'],
      ['2026-11-30T08:00:00Z', 'working', 'Bygger'],
    ]);
    const [job] = await createJobReader(createTailReader()).read(dir);
    expect(job.questionSince).toBeUndefined();
    expect(job.updatedAt).toBe(t('2026-12-02T11:30:00.000Z'));
  });

  it('no usable rows → undefined', async () => {
    await writeJob([]);
    await fsp.appendFile(path.join(dir, 'j1', 'timeline.jsonl'), 'trasig rad\n{"at":"inte ett datum","state":"blocked"}\n');
    const [job] = await createJobReader(createTailReader()).read(dir);
    expect(job.questionSince).toBeUndefined();
  });

  it('keeps the clock across incremental reads', async () => {
    await writeJob([['2026-12-01T10:00:00Z', 'blocked', 'Fråga A?']]);
    const reader = createJobReader(createTailReader());
    expect((await reader.read(dir))[0].questionSince).toBe(t('2026-12-01T10:00:00Z'));
    await appendRows([['2026-12-02T10:00:00Z', 'blocked', 'Fråga A?']]);
    expect((await reader.read(dir))[0].questionSince).toBe(t('2026-12-01T10:00:00Z'));
    await appendRows([['2026-12-02T11:00:00Z', 'blocked', 'Fråga B?']]);
    expect((await reader.read(dir))[0].questionSince).toBe(t('2026-12-02T11:00:00Z'));
  });

  it('never exposes detail', async () => {
    await writeJob([['2026-12-01T10:00:00Z', 'blocked', 'Fråga A?']]);
    const [job] = await createJobReader(createTailReader()).read(dir);
    expect(JSON.stringify(job)).not.toContain('Johans eget svar');
    expect(JSON.stringify(job)).not.toContain('Fråga A?');
  });

  it('uses worktreePath as cwd when set', async () => {
    await writeJob([], { cwd: '/Users/x/work', worktreePath: '/Users/x/work/status-board/.claude/worktrees/r' });
    const [job] = await createJobReader(createTailReader()).read(dir);
    expect(job.cwd).toBe('/Users/x/work/status-board/.claude/worktrees/r');
  });
});
