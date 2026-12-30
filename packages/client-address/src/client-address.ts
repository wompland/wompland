import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';

/**
 * The address a request came from. Behind a reverse proxy every connection
 * comes from the proxy, so with `trustProxy` it is the last X-Forwarded-For
 * entry: the one the proxy added. Earlier entries are whatever the client
 * sent, so they are never trusted.
 */
export function clientAddressResolver(trustProxy: boolean): (c: Context) => string {
  return (c) => {
    const forwarded = trustProxy
      ? c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()
      : undefined;
    return forwarded || (getConnInfo(c).remote.address ?? 'unknown');
  };
}
