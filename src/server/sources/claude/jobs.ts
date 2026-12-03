import fs from 'node:fs/promises';
import path from 'node:path';
import type { TailReader } from './tail.js';
import { cleanText } from './text.js';

/** A background job from `jobs/<id>/state.json`. `detail` is deliberately not read (it can hold Johan's own reply). */
export interface JobInfo {
  id: string;
  sessionId: string;
  /** `worktreePath` when set (the transcript lives there), else `cwd` */
  cwd: string;
  name?: string;
  /** `working` | `blocked` | `done` | `failed` | `stopped` */
  state?: string;
  /** `active` | `blocked` | `idle`; fresher than `state` */
  tempo?: string;
  needs?: string;
  needsAskText?: string;
  createdAt?: number;
  updatedAt?: number;
  /**
   * When the current question was asked: the earliest row of the trailing run of `blocked` rows in
   * `timeline.jsonl` whose (normalised) wait text is unchanged. Undefined when the window has no
   * such rows (derive then falls back to `updatedAt`).
   */
  questionSince?: number;
}

export interface JobReader { read(dir: string): Promise<JobInfo[]> }

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const time = (v: unknown): number | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v !== 'string') return undefined;
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : t;
};

export function parseJob(id: string, raw: unknown): JobInfo | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const sessionId = str(o.sessionId);
  const cwd = str(o.worktreePath) ?? str(o.cwd);
  if (!sessionId || !cwd) return null;
  const needsAsk = o.needsAsk as Record<string, unknown> | undefined;
  return {
    id, sessionId, cwd,
    name: str(o.name), state: str(o.state), tempo: str(o.tempo), needs: str(o.needs),
    needsAskText: typeof needsAsk === 'object' && needsAsk !== null ? str(needsAsk.text) : undefined,
    createdAt: time(o.createdAt), updatedAt: time(o.updatedAt),
  };
}

/**
 * Reads every `jobs/<id>/state.json` and follows `timeline.jsonl` incrementally (via the shared
 * TailReader) to know when the current blocked run began. State is kept per job between calls.
 */
interface Question { key: string; since: number }

/**
 * One timeline row folded into the current question. A new or changed wait text restarts the
 * clock; a repeat of the same text keeps it; a non-blocked row clears it. The row's text is only
 * compared, never returned.
 */
export function nextQuestion(current: Question | undefined, row: unknown): Question | undefined {
  if (typeof row !== 'object' || row === null) return current;
  const r = row as Record<string, unknown>;
  const at = time(r.at);
  if (at === undefined || typeof r.state !== 'string') return current;
  if (r.state !== 'blocked') return undefined;
  const raw = typeof r.detail === 'string' ? r.detail : typeof r.text === 'string' ? r.text : '';
  const key = cleanText(raw, Number.MAX_SAFE_INTEGER);
  return current && current.key === key ? current : { key, since: at };
}

/**
 * Reads every `jobs/<id>/state.json` and follows `timeline.jsonl` incrementally (via the shared
 * TailReader) to know when the current question was asked. State is kept per job between calls.
 */
export function createJobReader(tail: TailReader): JobReader {
  const questions = new Map<string, Question | undefined>();

  async function followTimeline(dir: string, id: string): Promise<number | undefined> {
    let q = questions.get(id);
    for (const line of await tail.read(path.join(dir, id, 'timeline.jsonl'))) {
      try { q = nextQuestion(q, JSON.parse(line)); } catch { continue; }
    }
    questions.set(id, q);
    return q?.since;
  }

  return {
    async read(dir) {
      let entries: string[];
      try {
        entries = (await fs.readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort();
      } catch {
        return [];
      }
      const out: JobInfo[] = [];
      for (const id of entries) {
        let job: JobInfo | null;
        try {
          job = parseJob(id, JSON.parse(await fs.readFile(path.join(dir, id, 'state.json'), 'utf8')));
        } catch {
          continue; // missing or half-written: skip this round
        }
        if (!job) continue;
        const since = await followTimeline(dir, id);
        out.push(since === undefined ? job : { ...job, questionSince: since });
      }
      for (const id of [...questions.keys()]) {
        if (entries.includes(id)) continue;
        questions.delete(id);
        tail.forget(path.join(dir, id, 'timeline.jsonl'));
      }
      return out;
    },
  };
}
