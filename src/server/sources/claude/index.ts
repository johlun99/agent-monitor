import fs from 'node:fs/promises';
import path from 'node:path';
import type { Agent } from '../../../shared/model.js';
import type { Source } from '../source.js';
import { deriveAgent } from './derive.js';
import { createJobReader, type JobInfo } from './jobs.js';
import { projectSlug } from './paths.js';
import { defaultIsAlive, readSessions, type SessionInfo } from './sessions.js';
import { readSubagents } from './subagents.js';
import { createTailReader } from './tail.js';
import { createTranscriptTracker, type TranscriptTracker } from './transcript.js';

/** How long "transcript not found in any project dir" is trusted before `projects/*` is searched again. */
export const LOCATE_RETRY_MS = 10_000;

export interface ClaudeSourceOptions {
  home: string;
  now?: () => number;
  isAlive?: (pid: number) => boolean;
  permissionHeuristic?: boolean;
  /** waiting at least this long → parked (default `PARKED_AFTER_MS`; `AI_MONITOR_PARK_HOURS` in main) */
  parkedAfterMs?: number;
}

/**
 * Reads `~/.claude` (never writes, never opens `*.key`) and turns it into Agent[].
 * Sessions and jobs are merged via `jobId`; transcripts are followed incrementally with one
 * TailReader and one tracker per transcript, kept between snapshots.
 */
export function createClaudeCodeSource(opts: ClaudeSourceOptions): Source {
  const home = opts.home;
  const now = opts.now ?? Date.now;
  const isAlive = opts.isAlive ?? defaultIsAlive;
  const permissionHeuristic = opts.permissionHeuristic ?? false;
  const parkedAfterMs = opts.parkedAfterMs;
  const dirs = { sessions: path.join(home, 'sessions'), jobs: path.join(home, 'jobs'), projects: path.join(home, 'projects') };

  const tail = createTailReader();
  const jobReader = createJobReader(tail);
  const trackers = new Map<string, TranscriptTracker>();
  /**
   * sessionId → the result of the `projects/*` search: the dir holding its transcript (kept), or null with the time
   * of the search ("not found" is retried after LOCATE_RETRY_MS: a new session's transcript appears with its first prompt).
   */
  const located = new Map<string, { dir: string | null; at: number }>();

  const isFile = async (p: string): Promise<boolean> => {
    try { return (await fs.stat(p)).isFile(); } catch { return false; }
  };

  /**
   * The dir under projects/ holding `<sessionId>.jsonl` (and its subagents/). Normally the cwd's slug;
   * when the transcript is not there, `projects/*` is searched: a dir found is cached, "not found" for
   * LOCATE_RETRY_MS, so projects/ is read at most once per session per window.
   * `listProjects` is shared by all lookups of one snapshot so projects/ is read at most once per poll.
   */
  async function transcriptDir(sessionId: string, cwd: string, at: number, listProjects: () => Promise<string[]>): Promise<string> {
    const computed = path.join(dirs.projects, projectSlug(cwd));
    // checked on every poll: a new session's transcript appears here with its first prompt
    if (await isFile(path.join(computed, `${sessionId}.jsonl`))) return computed;
    const hit = located.get(sessionId);
    if (hit && (hit.dir !== null || at - hit.at < LOCATE_RETRY_MS)) return hit.dir ?? computed;
    let found: string | null = null;
    if (!/[/\\]/.test(sessionId)) {
      for (const name of await listProjects()) {
        const dir = path.join(dirs.projects, name);
        if (dir !== computed && (await isFile(path.join(dir, `${sessionId}.jsonl`)))) { found = dir; break; }
      }
    }
    located.set(sessionId, { dir: found, at });
    return found ?? computed;
  }

  async function snapshot(): Promise<Agent[]> {
    const at = now();
    const sessions = await readSessions(dirs.sessions, isAlive);
    const jobs = await jobReader.read(dirs.jobs);

    const pairs: { session?: SessionInfo; job?: JobInfo }[] = [];
    const used = new Set<SessionInfo>();
    for (const job of jobs) {
      const session = sessions.find((s) => s.jobId === job.id);
      if (session) used.add(session);
      pairs.push({ session, job });
    }
    for (const session of sessions) if (!used.has(session)) pairs.push({ session });

    let projectNames: Promise<string[]> | undefined;
    const listProjects = () => (projectNames ??= fs.readdir(dirs.projects, { withFileTypes: true })
      .then((es) => es.filter((e) => e.isDirectory()).map((e) => e.name).sort(), () => []));

    const seenTranscripts = new Set<string>();
    const seenSessions = new Set<string>();
    const agents: Agent[] = [];
    const ids = new Set<string>();
    for (const { session, job } of pairs) {
      // A live session knows where it really runs; a finished job's state.json may have lost its worktreePath.
      const cwd = session?.cwd ?? job!.cwd;
      const sessionId = job?.sessionId ?? session!.sessionId;
      if (ids.has(sessionId)) continue;
      // Hidden either way (e.g. a finished job without a process): don't read its transcript.
      if (!deriveAgent({ session, job, subagents: [], now: at, permissionHeuristic })) continue;
      seenSessions.add(sessionId);
      const projectDir = await transcriptDir(sessionId, cwd, at, listProjects);
      const transcriptPath = path.join(projectDir, `${sessionId}.jsonl`);
      seenTranscripts.add(transcriptPath);
      let tracker = trackers.get(transcriptPath);
      if (!tracker) trackers.set(transcriptPath, (tracker = createTranscriptTracker()));
      tracker.ingest(await tail.read(transcriptPath));

      const agent = deriveAgent({
        session, job, transcript: tracker.summary(), now: at, permissionHeuristic, parkedAfterMs,
        subagents: await readSubagents(path.join(projectDir, sessionId, 'subagents'), at),
      });
      if (!agent) continue;
      ids.add(agent.id);
      agents.push(agent);
    }
    for (const p of [...trackers.keys()]) {
      if (seenTranscripts.has(p)) continue;
      trackers.delete(p);
      tail.forget(p);
    }
    for (const id of [...located.keys()]) if (!seenSessions.has(id)) located.delete(id);
    return agents;
  }

  return { id: 'claude-code', snapshot, watchPaths: () => [dirs.sessions, dirs.jobs, dirs.projects] };
}
