import type { AppCallerEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import { sendError } from './api.ts';
import type { AppDeps, SignIn } from './app.ts';

/** Room for the longest address a river can name. */
const MAX_BODY_BYTES = 16 * 1024;

const notice = z.object({ url: z.string() });

/**
 * `POST /api/list-changes`, where OpmlWomp says that a list changed or that RiverWomp may now
 * read it or no longer may: `ListChangeNotice` in `@wompland/domain`. Nothing in it is believed
 * but that it is time to ask again. The answer is the same whether or not a river has the list.
 */
export function listChangeRoutes(
  { config, listChanged }: Pick<AppDeps, 'config' | 'listChanged'>,
  signIn: SignIn,
): Hono<AppCallerEnv> {
  return new Hono<AppCallerEnv>().post(
    '/',
    signIn.requireAppToken('riverwomp.lists.notify'),
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => sendError(c, 413, `The body can be up to ${MAX_BODY_BYTES} bytes.`),
    }),
    async (c) => {
      const { data } = notice.safeParse(await c.req.json().catch(() => undefined));
      const origin = data && URL.parse(data.url)?.origin;
      if (data === undefined || origin === undefined || origin !== config.opmlWompOrigin) {
        return sendError(
          c,
          400,
          'Send JSON such as {"url": "https://…"}, with a list of OpmlWomp.',
        );
      }
      listChanged(data.url);
      return c.body(null, 204);
    },
  );
}
