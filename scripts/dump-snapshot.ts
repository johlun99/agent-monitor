// Prints the Claude Code snapshot for ~/.claude (read-only).
//   npx tsx scripts/dump-snapshot.ts            full Agent[] as JSON
//   npx tsx scripts/dump-snapshot.ts --summary  one line per agent plus counts (no wait texts)
import os from 'node:os';
import path from 'node:path';
import { createClaudeCodeSource } from '../src/server/sources/claude/index.js';

const home = process.env.CLAUDE_HOME ?? path.join(os.homedir(), '.claude');
const agents = await createClaudeCodeSource({ home }).snapshot();

if (!process.argv.includes('--summary')) {
  console.log(JSON.stringify({ at: Date.now(), agents }, null, 2));
} else {
  const hours = (ms: number) => `${(ms / 3_600_000).toFixed(1)} h`;
  for (const a of agents) {
    const waited = a.waitingSince !== undefined ? ` waited ${hours(Date.now() - a.waitingSince)}` : '';
    console.log(`${a.state.padEnd(7)} ${a.parked ? 'parked' : '      '} ${a.kind.padEnd(11)} process=${a.hasProcess ? 'y' : 'n'} subs=${a.subagents.length} ${a.project} · ${a.name}${waited}`);
  }
  const count = (f: (a: (typeof agents)[number]) => boolean) => agents.filter(f).length;
  console.log(`total ${agents.length} · working ${count((a) => a.state === 'working')} · idle ${count((a) => a.state === 'idle')} · waiting ${count((a) => a.state === 'waiting' && !a.parked)} fresh + ${count((a) => a.parked)} parked`);
}
