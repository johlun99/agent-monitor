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

export interface ClaudeSourceOptions { home: string; now?: () => number; isAlive?: (pid: number) => boolean; permissionHeuristic?: boolean }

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
  const dirs = { sessions: path.join(home, 'sessions'), jobs: path.join(home, 'jobs'), projects: path.join(home, 'projects') };

  const tail = createTailReader();
  const jobReader = createJobReader(tail);
  const trackers = new Map<string, TranscriptTracker>();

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

    const seenTranscripts = new Set<string>();
    const agents: Agent[] = [];
    const ids = new Set<string>();
    for (const { session, job } of pairs) {
      const cwd = job?.cwd ?? session!.cwd;
      const sessionId = job?.sessionId ?? session!.sessionId;
      if (ids.has(sessionId)) continue;
      // Hidden either way (e.g. a finished job without a process): don't read its transcript.
      if (!deriveAgent({ session, job, subagents: [], now: at, permissionHeuristic })) continue;
      const projectDir = path.join(dirs.projects, projectSlug(cwd));
      const transcriptPath = path.join(projectDir, `${sessionId}.jsonl`);
      seenTranscripts.add(transcriptPath);
      let tracker = trackers.get(transcriptPath);
      if (!tracker) trackers.set(transcriptPath, (tracker = createTranscriptTracker()));
      tracker.ingest(await tail.read(transcriptPath));

      const agent = deriveAgent({
        session, job, transcript: tracker.summary(), now: at, permissionHeuristic,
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
    return agents;
  }

  return { id: 'claude-code', snapshot, watchPaths: () => [dirs.sessions, dirs.jobs, dirs.projects] };
}
