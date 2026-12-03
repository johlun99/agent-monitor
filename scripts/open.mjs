import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: { theme: { type: 'string', default: 'deepsea' }, sim: { type: 'string' } },
});
const port = process.env.PORT ?? '4317';
let url = `http://127.0.0.1:${port}/?theme=${encodeURIComponent(values.theme)}`;
if (values.sim) url += `&sim=${encodeURIComponent(values.sim)}`;
spawn('open', ['-na', 'Google Chrome', '--args', `--app=${url}`], { stdio: 'inherit' });
