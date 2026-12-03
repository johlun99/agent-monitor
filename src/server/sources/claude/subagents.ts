import fs from 'node:fs/promises';
import path from 'node:path';
import type { SubAgent } from '../../../shared/model.js';
import { cleanText } from './text.js';

/** A sub-agent counts as recent (listed) when its transcript changed within this window. */
export const SUBAGENT_RECENT_MS = 2 * 60_000;

/**
 * Reads `<dir>/agent-*.meta.json`. Lists only sub-agents whose `.jsonl` changed in the last
 * 2 min (a session can hold hundreds of finished ones); `active` = `finished !== true`.
 */
export async function readSubagents(dir: string, now: number): Promise<SubAgent[]> {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const out: SubAgent[] = [];
  for (const name of names.filter((n) => n.endsWith('.meta.json')).sort()) {
    const id = name.slice(0, -'.meta.json'.length);
    try {
      const { mtimeMs } = await fs.stat(path.join(dir, `${id}.jsonl`));
      if (now - mtimeMs >= SUBAGENT_RECENT_MS) continue;
      const meta = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')) as Record<string, unknown>;
      const description = typeof meta.description === 'string' ? cleanText(meta.description, 80) : '';
      const fallback = typeof meta.agentType === 'string' ? meta.agentType : 'sub-agent';
      out.push({ id, description: description || fallback, active: meta.finished !== true });
    } catch {
      continue;
    }
  }
  return out;
}
