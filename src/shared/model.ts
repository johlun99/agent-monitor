export type AgentState = 'working' | 'waiting' | 'idle';
export interface Activity { tool: string; target?: string; at: number }
export interface SubAgent { id: string; description: string; active: boolean }
export interface Agent {
  id: string; source: 'claude-code'; name: string; project: string; cwd: string;
  kind: 'interactive' | 'background'; state: AgentState; activity?: Activity;
  waitingFor?: string; waitingSince?: number; parked: boolean; hasProcess: boolean;
  subagents: SubAgent[]; startedAt: number; lastActivityAt: number; tokensPerMin?: number;
}
export interface UsageWindow { pct: number; resetsAt: number }
export interface UsageLimits {
  session: UsageWindow; week: UsageWindow & { evenPacePct: number };
  updatedAt: number; stale: boolean;
  projection?: { ratePerHour: number; hitsAt?: number; beforeReset: boolean };
}
export interface UsageBucket { at: number; byProject: Record<string, number> }
export interface Usage {
  limits?: UsageLimits;
  burn: { bucketMs: number; buckets: UsageBucket[]; nowPerMin: number };
  top: { agentId: string; tokensPerMin: number }[];
}
export interface Snapshot { at: number; agents: Agent[]; usage?: Usage }
export const USAGE_STALE_MS = 60 * 60_000;
export const PARKED_AFTER_MS = 8 * 60 * 60 * 1000;
export const DEFAULT_PORT = 4317;
export const FADE_OUT_MS = 1500;
