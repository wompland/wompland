import type { Context } from 'hono';

import type { Config } from '../config.ts';

/** This server's address as the browser reaches it: the http(s) base and the socket origin. */
export interface ServerOrigin {
  /** Origin with a trailing slash, the form the FeedLand clients concatenate onto. */
  base: string;
  /** `ws:` or `wss:` origin for `/_ws/`. */
  socket: string;
}

/**
 * `APP_URL` when set and public, otherwise the request origin. Any client can send forwarded
 * headers, so `X-Forwarded-Proto` and `X-Forwarded-Host` never count.
 */
export function serverOrigin(c: Context, config: Pick<Config, 'publicUrl'>): ServerOrigin {
  const origin = config.publicUrl ?? new URL(c.req.url).origin;
  return { base: `${origin}/`, socket: origin.replace(/^http/, 'ws') };
}
