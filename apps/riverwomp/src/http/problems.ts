import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import type { AppDeps } from './app.ts';
import { sendError } from './api.ts';

/** More than an OpmlWomp list holds: 5,000 feeds and 50 included lists. */
const MAX_URLS = 6_000;

/** Room for that many addresses of about 350 characters. */
const MAX_BODY_BYTES = 2 * 1024 * 1024;

const requestSchema = z.object({ urls: z.array(z.string()) });

/**
 * What River knows to be wrong with the feeds and lists at the addresses in the body.
 * It asks for no sign-in, and names no address the caller did not, but for the new one
 * of a feed that moved.
 */
export function problemRoutes({ store }: Pick<AppDeps, 'store'>): Hono {
  return new Hono().post(
    '/api/problems',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => sendError(c, 413, `The body can be up to ${MAX_BODY_BYTES} bytes.`),
    }),
    async (c) => {
      const request = requestSchema.safeParse(await c.req.json().catch(() => undefined));
      if (!request.success) return sendError(c, 400, 'Send JSON such as {"urls": ["https://…"]}.');
      const { urls } = request.data;
      if (urls.length > MAX_URLS)
        return sendError(c, 413, `Ask about at most ${MAX_URLS} addresses at once.`);
      c.header('Cache-Control', 'no-store');
      return c.json({ problems: store.problems.forUrls(urls) });
    },
  );
}
