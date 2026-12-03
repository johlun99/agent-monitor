import { maskSecrets } from './secrets.js';

const BASH_MAX = 60;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const basename = (p: string): string => p.replace(/\/+$/, '').split('/').pop() || p;

/**
 * A short, human summary of a tool call's input (spec 7.3, "Aktivitet"), with obvious secrets
 * masked before anything is shortened. Unknown tools → undefined.
 */
export function summarizeToolInput(tool: string, input: Record<string, unknown>): string | undefined {
  const target = rawTarget(tool, input);
  return target === undefined ? undefined : maskSecrets(target);
}

function rawTarget(tool: string, input: Record<string, unknown>): string | undefined {
  switch (tool) {
    case 'Read':
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit': {
      const p = str(input.file_path) ?? str(input.notebook_path);
      return p && basename(p);
    }
    case 'Bash': {
      const raw = str(input.command);
      if (!raw) return undefined;
      const cmd = maskSecrets(raw.replace(/\s+/g, ' ').trim());
      return cmd.length > BASH_MAX ? cmd.slice(0, BASH_MAX) + '…' : cmd;
    }
    case 'Grep':
    case 'Glob':
      return str(input.pattern);
    case 'WebSearch':
      return str(input.query);
    case 'Agent':
    case 'Task':
      return str(input.description);
    default:
      return undefined;
  }
}

/** Display name for a tool: `mcp__claude_ai_Asana__get_task` → `Asana · get_task`; others unchanged. */
export function toolLabel(name: string): string {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  if (!m) return name;
  const server = m[1].replace(/^claude_ai_/, '').replace(/_/g, ' ').trim();
  return server ? `${server} · ${m[2]}` : name;
}
