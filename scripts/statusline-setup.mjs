// npm run statusline [-- --settings=<file>]
// Prints the settings.json snippet that makes Claude Code run scripts/statusline.mjs, plus a ready-to-paste `!` line
// that adds it after a backup. Reads ~/.claude/settings.json (or --settings) but NEVER writes it: you run the line.
// Run it under `nvm use 22`: that Node's absolute path goes into the snippet.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { appPaths } from './platform.mjs';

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
const backupDir = appPaths({ platform: process.platform, env: process.env, home }).backupDir;
// One node -e does guard, backup and write: it refuses if a statusLine appeared since this line was printed, and the
// backup gets a unique timestamped name (COPYFILE_EXCL) so a repeated paste never replaces the original backup.
const js = [
  "const fs=require('fs'),path=require('path');const f=process.argv[1],dir=process.argv[2];",
  "const s=fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):{};",
  "if(s.statusLine!==undefined){console.error('statusLine finns redan');process.exit(1)}",
  "if(fs.existsSync(f)){fs.mkdirSync(dir,{recursive:true});",
  "const t=new Date().toISOString().replace(/[-:T]/g,'').replace('.','-').slice(0,18);",
  "fs.copyFileSync(f,path.join(dir,'settings.json.'+t+'.bak'),fs.constants.COPYFILE_EXCL)}",
  `s.statusLine=${JSON.stringify(snippet.statusLine)};`,
  "fs.writeFileSync(f,JSON.stringify(s,null,2)+'\\n')",
].join('');
const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
const bang = `!${q(process.execPath)} -e ${q(js)} ${q(settings)} ${q(backupDir)}`;

console.log(`Lägg till i ${settings}:\n`);
console.log(JSON.stringify(snippet, null, 2));
console.log('\nEller klistra in den här raden i Claude Code (säkerhetskopierar först, skriver bara nyckeln statusLine):\n');
console.log(bang);
