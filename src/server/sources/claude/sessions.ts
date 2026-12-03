import fs from 'node:fs/promises';
import path from 'node:path';

/** A live, visible `sessions/<pid>.json` (spare, dead and parked files are already filtered out). */
export interface SessionInfo {
  pid: number;
  sessionId: string;
  cwd: string;
  kind: 'interactive' | 'bg';
  name?: string;
  nameSource?: string;
  /** `busy` | `idle` | `waiting` | `shell` (see docs/notes/claude-data.md) */
  status?: string;
  /** set with `status: waiting`, e.g. `permission prompt` */
  waitingFor?: string;
  jobId?: string;
  startedAt?: number;
  updatedAt?: number;
  statusUpdatedAt?: number;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

export function defaultIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function parseSession(raw: unknown): (SessionInfo & { spare: boolean; parkedJobId?: string }) | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const pid = num(o.pid);
  const sessionId = str(o.sessionId);
  const cwd = str(o.cwd);
  if (pid === undefined || !sessionId || !cwd) return null;
  return {
    pid, sessionId, cwd,
    kind: o.kind === 'bg' ? 'bg' : 'interactive',
    name: str(o.name), nameSource: str(o.nameSource), status: str(o.status), waitingFor: str(o.waitingFor),
    jobId: str(o.jobId), startedAt: num(o.startedAt), updatedAt: num(o.updatedAt), statusUpdatedAt: num(o.statusUpdatedAt),
    spare: o.spare === true, parkedJobId: str(o.parkedJobId),
  };
}

/**
 * Reads `<dir>/*.json` (never the `.key` files beside them). Skips unparsable (half-written)
 * files for this round, spare processes, dead pids and terminals parked as a background job.
 */
export async function readSessions(dir: string, isAlive: (pid: number) => boolean): Promise<SessionInfo[]> {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const out: SessionInfo[] = [];
  for (const name of names.filter((n) => n.endsWith('.json')).sort()) {
    let parsed: ReturnType<typeof parseSession>;
    try {
      parsed = parseSession(JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')));
    } catch {
      continue;
    }
    if (!parsed || parsed.spare || parsed.parkedJobId || !isAlive(parsed.pid)) continue;
    const { spare: _spare, parkedJobId: _parked, ...info } = parsed;
    out.push(info);
  }
  return out;
}
