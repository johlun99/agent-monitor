import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PORT } from '../shared/model.js';
import { dataDir, parseParkHours } from './config.js';
import { createClaudeCodeSource } from './sources/claude/index.js';
import { createUsageService } from './usage/index.js';
import { createSnapshotHub } from './hub.js';
import { readBuildId } from './build.js';
import { createHttpServer } from './http.js';
import { createStallHandler, logLine } from './recovery.js';
import { createWatchdog } from './watchdog.js';

const log = (text: string): void => console.log(logLine(text));
const logError = (text: string): void => console.error(logLine(text));

const HOST = '127.0.0.1';
const rawPort = process.env.PORT ?? String(DEFAULT_PORT);
const port = Number(rawPort);
if (!/^\d+$/.test(rawPort) || port > 65535) {
  logError(`ogiltigt PORT-värde "${rawPort}" (förväntade ett heltal 0-65535)`);
  process.exit(1);
}
const park = parseParkHours(process.env.AI_MONITOR_PARK_HOURS);
if (!park.ok) {
  logError(park.message.replace(/^ai-monitor: /, ''));
  process.exit(1);
}
const home = process.env.CLAUDE_HOME ?? join(homedir(), '.claude');
const source = createClaudeCodeSource({
  home, permissionHeuristic: process.env.PERMISSION_HEURISTIC === '1', parkedAfterMs: park.ms,
});
let usageDir: string;
try {
  usageDir = dataDir(process.env, homedir());
} catch (e) {
  logError((e as Error).message.replace(/^ai-monitor: /, ''));
  process.exit(1);
}
const usage = createUsageService({ projectsDir: join(home, 'projects'), dataDir: usageDir });
const hub = createSnapshotHub({ source, usage });
const staticDir = fileURLToPath(new URL('../web', import.meta.url));
const server = createHttpServer({ hub, staticDir, build: readBuildId(fileURLToPath(import.meta.url)) });

server.on('error', (err: NodeJS.ErrnoException) => {
  logError(`kunde inte lyssna på ${HOST}:${port}: ${err.code ?? err.message}`);
  process.exit(1);
});
const watchdog = createWatchdog({
  now: Date.now,
  setInterval,
  clearInterval,
  lastPollAt: () => hub.lastPollAt(),
  onStall: createStallHandler({
    env: process.env,
    uid: process.getuid!(),
    ready: () => hub.ready(),
    log,
    resources: () => process.getActiveResourcesInfo(),
    spawn: spawnSync,
    exit: (code) => process.exit(code),
  }),
});
hub.start();
usage.start();
watchdog.start();
server.listen(port, HOST, () => log(`http://${HOST}:${port}`));

function shutdown(): void {
  // Never hang: if the close below does not finish (a stuck connection, a stuck filesystem), exit anyway.
  setTimeout(() => process.exit(0), 3000).unref();
  watchdog.stop();
  usage.stop();
  hub.stop();
  server.closeAllConnections();
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
