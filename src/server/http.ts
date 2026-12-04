import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pipeline } from 'node:stream';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { formatSseEvent } from './sse.js';
import type { SnapshotHub } from './hub.js';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

/** How often /events says `alive`, with the time of the hub's latest finished poll: the client's proof that data is live. */
export const ALIVE_MS = 5000;

const NOT_BUILT = 'Webbappen är inte byggd – kör npm run build';

/**
 * `build` identifies the code this process runs (see readBuildId); /api/health reports it, so that the app's launcher can
 * tell a server that still runs old code (the files under dist/web are read per request, so a rebuild changes them under it).
 */
export function createHttpServer(o: { hub: SnapshotHub; staticDir: string; build?: string }): Server {
  const root = resolve(o.staticDir);

  const server: Server = createServer((req, res) => {
    // Skydd mot DNS-rebinding: bara lokala värdnamn med rätt port
    const port = (server.address() as AddressInfo | null)?.port;
    const host = req.headers.host?.toLowerCase();
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Forbidden');
      return;
    }
    const rawPath = (req.url ?? '/').split('?')[0]!.split('#')[0]!;

    const isGet = req.method === 'GET';
    if (!isGet && !(req.method === 'HEAD' && rawPath !== '/events')) {
      res.writeHead(405, { Allow: rawPath === '/events' ? 'GET' : 'GET, HEAD' }).end();
      return;
    }

    if (rawPath === '/api/snapshot') {
      // Before the first poll there is nothing real to give: "not loaded yet" is not "0 agents".
      if (!o.hub.ready()) {
        res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '1' });
        res.end('Not ready');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(o.hub.current()));
      return;
    }

    if (rawPath === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ build: o.build ?? 'unknown', polledAt: o.hub.lastPollAt() }));
      return;
    }

    if (rawPath === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
      });
      const alive = () => res.write(formatSseEvent('alive', { polledAt: o.hub.lastPollAt() }));
      // Not ready yet: the first poll's snapshot reaches this client through the subscription.
      if (o.hub.ready()) res.write(formatSseEvent('snapshot', o.hub.current()));
      else res.flushHeaders();
      alive();
      const unsubscribe = o.hub.subscribe((s) => res.write(formatSseEvent('snapshot', s)));
      const beat = setInterval(alive, ALIVE_MS);
      const cleanup = () => {
        clearInterval(beat);
        unsubscribe();
      };
      res.on('close', cleanup);
      res.on('error', cleanup);
      return;
    }

    void serveStatic(rawPath, root, req.method === 'HEAD', res);
  });
  return server;
}

async function serveStatic(
  rawPath: string,
  root: string,
  head: boolean,
  res: import('node:http').ServerResponse,
): Promise<void> {
  const notFound = () => res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return void notFound();
  }
  if (decoded.includes('\0')) return void notFound();
  if (decoded.endsWith('/')) decoded += 'index.html';
  const isIndex = decoded === '/index.html';
  const file = resolve(root, '.' + decoded);
  if (!file.startsWith(root + sep)) return void notFound();
  try {
    const st = await stat(file);
    if (!st.isFile()) return void notFound();
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': st.size,
    });
    if (head) return void res.end();
    pipeline(createReadStream(file), res, () => {});
  } catch (e) {
    // A missing build must not look like a missing page: say what to do.
    if (isIndex && (e as NodeJS.ErrnoException).code === 'ENOENT') {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end(head ? undefined : NOT_BUILT);
      return;
    }
    notFound();
  }
}
