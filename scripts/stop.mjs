// npm run stop [-- --unload] [--label=<label>]
// Stops the server that AI Monitor.app runs as a launchd job (SIGTERM to the job; the app starts it again on demand).
// On Linux it stops the systemd user unit (systemctl --user stop, which blocks until it is down); --unload is macOS only.
// --unload boots the job out of launchd instead. A server started with `npm start` is stopped with Ctrl-C.
import { parseArgs } from 'node:util';
import { DEFAULT_LABEL, parseLabel } from './app-bundle.mjs';
import { jobState, planStop, realExec } from './app-state.mjs';
import { planStopLinux, unitName } from './linux-app.mjs';

if (process.platform === 'linux') {
  const { values } = parseArgs({ options: { unload: { type: 'boolean' }, label: { type: 'string' } } });
  let unit;
  try { unit = unitName(values.label ?? DEFAULT_LABEL); } catch (e) { console.error(`stop: ${e.message}`); process.exit(1); }
  const plan = planStopLinux({ unit, unload: values.unload === true, exec: realExec });
  if (plan.action === 'unsupported') {
    console.error(`stop: ${plan.message}`);
    process.exit(1);
  }
  console.log(`stop: ${plan.message}`);
  if (plan.command) {
    const [cmd, ...args] = plan.command;
    const r = realExec(cmd, args);
    if (r.status !== 0) {
      console.error(`stop: ${plan.command.join(' ')} failed (${r.status}): ${r.stderr.trim()}`);
      process.exit(1);
    }
    console.log('stop: stopped');
  }
} else {
  const { values } = parseArgs({ options: { unload: { type: 'boolean' }, label: { type: 'string' } } });
  let label;
  try { label = parseLabel(values.label ?? DEFAULT_LABEL); } catch (e) { console.error(`stop: ${e.message}`); process.exit(1); }
  const uid = process.getuid();
  const plan = planStop({ label, uid, unload: values.unload === true, exec: realExec });
  console.log(`stop: ${plan.message}`);
  if (plan.command) {
    const [cmd, ...args] = plan.command;
    const r = realExec(cmd, args);
    if (r.status !== 0) {
      console.error(`stop: ${plan.command.join(' ')} failed (${r.status}): ${r.stderr.trim()}`);
      process.exit(1);
    }
    if (plan.action === 'kill') {
      for (let i = 0; i < 50 && jobState({ label, uid, exec: realExec }).running; i++) await new Promise((res) => setTimeout(res, 100));
      if (jobState({ label, uid, exec: realExec }).running) {
        console.error('stop: the server is still running after 5 s');
        process.exit(1);
      }
      console.log('stop: stopped');
    } else {
      console.log('stop: unloaded');
    }
  }
}
