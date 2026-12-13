import type { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';

/**
 * Makes a test's HTTP server close each connection after its response. Node closes
 * an idle keep-alive socket after five seconds, and a fetch that reuses one as it
 * closes fails with ECONNRESET, which a test that works for five seconds can hit.
 */
export function closeConnections<Server extends EventEmitter>(server: Server): Server {
  server.prependListener('request', (_req: unknown, res: ServerResponse) =>
    res.setHeader('connection', 'close'),
  );
  return server;
}
