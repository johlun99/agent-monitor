import { PARKED_AFTER_MS, type Agent, type AgentState, type SubAgent } from '../../../shared/model.js';
import { summarizeToolInput, toolLabel } from './activity.js';
import type { JobInfo } from './jobs.js';
import { projectName } from './paths.js';
import type { SessionInfo } from './sessions.js';
import { cleanText, collapseText, lastSentence } from './text.js';
import type { TranscriptSummary } from './transcript.js';

export interface DeriveInput {
  /** a live session file (absent: no process) */
  session?: SessionInfo;
  job?: JobInfo;
  transcript?: TranscriptSummary;
  subagents: SubAgent[];
  now: number;
  permissionHeuristic: boolean;
  /** waiting at least this long → parked (default `PARKED_AFTER_MS`) */
  parkedAfterMs?: number;
}

/** Heuristic only (behind `permissionHeuristic`, default off): busy with a tool_use unanswered this long. */
export const PERMISSION_HEURISTIC_MS = 6_000;

const WAITING_DEFAULT = 'Väntar på dig';
const PERMISSION_DEFAULT = 'Väntar på behörighet';

interface Mode { state: AgentState; waitingFor?: string; waitingSince?: number }

const nonBlank = (s: string | undefined): string | undefined => {
  const c = s === undefined ? '' : cleanText(s);
  return c === '' ? undefined : c;
};

/** The command as written (masked): no markdown stripping, which would eat `__init__` or `*.js`. */
function wantsToRun(tool: { name: string; input: Record<string, unknown> }): string {
  const target = summarizeToolInput(tool.name, tool.input);
  return collapseText(`Vill köra: ${toolLabel(tool.name)}${target ? ` ${target}` : ''}`);
}

/** Spec 7.3, background rows. Returns null when the job should not be shown. */
function jobMode(job: JobInfo, hasProcess: boolean, now: number): Mode | null {
  if (job.tempo === 'active') return hasProcess ? { state: 'working' } : null;
  if (job.tempo === 'blocked' || job.state === 'blocked') {
    return {
      state: 'waiting',
      waitingFor: nonBlank(job.needs) ?? nonBlank(job.needsAskText) ?? WAITING_DEFAULT,
      waitingSince: job.questionSince ?? job.updatedAt ?? now,
    };
  }
  return hasProcess ? { state: 'idle' } : null;
}

/** Spec 7.3, interactive rows; the permission signal is documented in docs/notes/claude-data.md. */
function sessionMode(s: SessionInfo, t: TranscriptSummary | undefined, now: number, heuristic: boolean): Mode {
  const question = t?.pendingQuestion;
  if (question) return { state: 'waiting', waitingFor: cleanText(question.text), waitingSince: question.since };

  const pendingTool = t?.pendingTool;
  if (s.status === 'waiting' && s.waitingFor !== 'dialog open') {
    const waitingFor = s.waitingFor === 'permission prompt'
      ? (pendingTool && pendingTool.name !== 'AskUserQuestion' ? wantsToRun(pendingTool) : PERMISSION_DEFAULT)
      : WAITING_DEFAULT;
    return { state: 'waiting', waitingFor, waitingSince: s.statusUpdatedAt ?? pendingTool?.since ?? now };
  }

  if (s.status === 'busy') {
    if (heuristic && pendingTool && now - pendingTool.since >= PERMISSION_HEURISTIC_MS) {
      return { state: 'waiting', waitingFor: wantsToRun(pendingTool), waitingSince: pendingTool.since };
    }
    return { state: 'working' };
  }

  const text = t?.lastAssistantText;
  if (text && cleanText(text.text, Number.MAX_SAFE_INTEGER).endsWith('?')) {
    return { state: 'waiting', waitingFor: lastSentence(text.text), waitingSince: text.at };
  }
  return { state: 'idle' };
}

/** Spec 7.2: user/peer session name, custom-title, agent-name, ai-title, job name, derived name, project. */
function pickName(s: SessionInfo | undefined, job: JobInfo | undefined, t: TranscriptSummary | undefined, project: string): string {
  const explicit = s && (s.nameSource === 'user' || s.nameSource === 'peer') ? s.name : undefined;
  const titles = t?.titles ?? {};
  for (const c of [explicit, titles.custom, titles.agent, titles.ai, job?.name, s?.name]) {
    const v = c?.trim();
    if (v) return v;
  }
  return project;
}

export function deriveAgent(i: DeriveInput): Agent | null {
  const { session, job, transcript, now } = i;
  if (!session && !job) return null;
  const hasProcess = session !== undefined;

  const mode = job ? jobMode(job, hasProcess, now) : sessionMode(session!, transcript, now, i.permissionHeuristic);
  if (!mode) return null;

  // A live session's cwd wins: a finished job's state.json may have lost its worktreePath.
  const cwd = session?.cwd ?? job!.cwd;
  const project = projectName(cwd);
  const startedAt = session?.startedAt ?? job?.createdAt ?? transcript?.lastEventAt ?? now;
  const lastActivityAt = Math.max(
    startedAt,
    transcript?.lastEventAt ?? 0,
    session?.updatedAt ?? 0,
    job?.updatedAt ?? 0,
  );
  const tool = transcript?.lastTool;
  const target = tool && summarizeToolInput(tool.name, tool.input);
  const waiting = mode.state === 'waiting';
  const waitingSince = waiting ? mode.waitingSince ?? now : undefined;

  return {
    id: job?.sessionId ?? session!.sessionId,
    source: 'claude-code',
    name: pickName(session, job, transcript, project),
    project,
    cwd,
    kind: job || session?.kind === 'bg' ? 'background' : 'interactive',
    state: mode.state,
    ...(tool && { activity: { tool: toolLabel(tool.name), ...(target !== undefined && { target }), at: tool.at } }),
    ...(waiting && { waitingFor: mode.waitingFor ?? WAITING_DEFAULT, waitingSince }),
    parked: waiting && waitingSince !== undefined && now - waitingSince >= (i.parkedAfterMs ?? PARKED_AFTER_MS),
    hasProcess,
    subagents: i.subagents,
    startedAt,
    lastActivityAt,
  };
}
