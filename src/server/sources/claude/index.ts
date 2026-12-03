import type { Source } from '../source.js';

export interface ClaudeSourceOptions { home: string; now?: () => number; isAlive?: (pid: number) => boolean; permissionHeuristic?: boolean }

export function createClaudeCodeSource(_opts: ClaudeSourceOptions): Source {
  return { id: 'claude-code', snapshot: async () => [], watchPaths: () => [] };
}
