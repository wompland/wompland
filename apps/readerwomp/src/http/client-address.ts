import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';

/**
 * Where a request came from. Behind a reverse proxy every connection comes from the proxy, so with
 * `trustProxy` it is the last X-Forwarded-For entry, which the proxy added. The entries before it
 * are whatever the client sent.
 */
export function clientAddress(trustProxy: boolean): (c: Context) => string {
  return (c) => {
    const forwarded = trustProxy
      ? c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()
      : undefined;
    return forwarded || (getConnInfo(c).remote.address ?? 'unknown');
  };
}
