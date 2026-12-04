// npm run statusline [-- --settings=<file>]
// Prints the settings.json snippet that makes Claude Code run scripts/statusline.mjs, plus a ready-to-paste `!` line
// that adds it after a backup. Reads ~/.claude/settings.json (or --settings) but NEVER writes it: you run the line.
// Run it under `nvm use 22`: that Node's absolute path goes into the snippet.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { settings: { type: 'string' } } });
const home = homedir();
const settings = resolve(values.settings ?? join(home, '.claude', 'settings.json'));
const script = join(dirname(fileURLToPath(import.meta.url)), 'statusline.mjs');
const major = Number(process.versions.node.split('.')[0]);
if (major !== 22) {
  console.error(`statusline: run this under Node 22 (now ${process.versions.node}): source ~/.nvm/nvm.sh && nvm use 22`);
  process.exit(1);
}

let current = {};
if (existsSync(settings)) {
  try { current = JSON.parse(readFileSync(settings, 'utf8')); } catch {
    console.error(`statusline: cannot parse ${settings}`);
    process.exit(1);
  }
}
if (current && typeof current === 'object' && current.statusLine !== undefined) {
  console.log(`Varning: ${settings} har redan en statusLine. Inget utdrag skrivs ut.`);
  console.log('Slå ihop den manuellt, så att kommandot också kör:');
  console.log(`  "${process.execPath}" "${script}"`);
  process.exit(0);
}

const command = `"${process.execPath}" "${script}"`;
const snippet = { statusLine: { type: 'command', command } };
const backupDir = join(home, 'Library', 'Application Support', 'ai-monitor', 'backup');
const js = `const fs=require('fs');const f=process.argv[1];const s=fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):{};s.statusLine=${JSON.stringify(snippet.statusLine)};fs.writeFileSync(f,JSON.stringify(s,null,2)+'\\n')`;
const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
const bang = `!mkdir -p ${q(backupDir)} && { [ ! -f ${q(settings)} ] || cp ${q(settings)} ${q(join(backupDir, 'settings.json.bak'))}; } && ${q(process.execPath)} -e ${q(js)} ${q(settings)}`;

console.log(`Lägg till i ${settings}:\n`);
console.log(JSON.stringify(snippet, null, 2));
console.log('\nEller klistra in den här raden i Claude Code (säkerhetskopierar först, skriver bara nyckeln statusLine):\n');
console.log(bang);
