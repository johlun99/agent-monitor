import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PORT } from '../shared/model.js';
import { parseParkHours } from './config.js';
import { createClaudeCodeSource } from './sources/claude/index.js';
import { createSnapshotHub } from './hub.js';
import { createHttpServer } from './http.js';

const HOST = '127.0.0.1';
const rawPort = process.env.PORT ?? String(DEFAULT_PORT);
const port = Number(rawPort);
if (!/^\d+$/.test(rawPort) || port > 65535) {
  console.error(`ai-monitor: ogiltigt PORT-värde "${rawPort}" (förväntade ett heltal 0-65535)`);
  process.exit(1);
}
const park = parseParkHours(process.env.AI_MONITOR_PARK_HOURS);
if (!park.ok) {
  console.error(park.message);
  process.exit(1);
}
const home = process.env.CLAUDE_HOME ?? join(homedir(), '.claude');
const source = createClaudeCodeSource({
  home, permissionHeuristic: process.env.PERMISSION_HEURISTIC === '1', parkedAfterMs: park.ms,
});
const hub = createSnapshotHub({ source });
const staticDir = fileURLToPath(new URL('../web', import.meta.url));
const server = createHttpServer({ hub, staticDir });

server.on('error', (err: NodeJS.ErrnoException) => {
  console.error(`ai-monitor: kunde inte lyssna på ${HOST}:${port}: ${err.code ?? err.message}`);
  process.exit(1);
});
hub.start();
server.listen(port, HOST, () => console.log(`ai-monitor: http://${HOST}:${port}`));

function shutdown(): void {
  hub.stop();
  server.closeAllConnections();
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
