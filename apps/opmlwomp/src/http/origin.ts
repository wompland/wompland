import type { Context } from 'hono';

import type { Config } from '../config.ts';

/**
 * This server's origin as the browser reaches it. Any client can send forwarded
 * headers, so `X-Forwarded-Proto` and `X-Forwarded-Host` never count.
 */
export function serverOrigin(c: Context, { publicOrigin }: Pick<Config, 'publicOrigin'>): string {
  return publicOrigin ?? new URL(c.req.url).origin;
}
