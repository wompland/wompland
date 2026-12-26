import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { log } from '@wompland/telemetry';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import type { Webhooks } from '../db/webhooks.ts';
import type { Publisher } from '../publisher.ts';
import type { SiteName } from '../site.ts';

export interface WebhookRoutesDeps {
  webhooks: Webhooks;
  publisher: Publisher;
}

/** Room for a push that names some ten thousand files. GitHub sends up to 25 MB, which is too much here. */
const MAX_BODY_BYTES = 5 * 1024 * 1024;
/** Anyone can send something here, and the memory of the container has to hold all of it. */
const MAX_AT_ONCE = 10;

/** The part of a push that says whether it is one for the site. */
const pushSchema = z.object({
  ref: z.string(),
  /** The newest commit of the branch now. It becomes an argument of git. */
  after: z.string().regex(/^[0-9a-f]{40,64}$/),
  repository: z.object({ default_branch: z.string() }),
});

export const webhookAddress = (site: SiteName, appUrl: string) =>
  new URL(`/webhooks/github/${site}`, appUrl).href;

export const newWebhookSecret = () => randomBytes(32).toString('hex');

/** What GitHub calls. Nobody is signed in here, so the signature is all that counts. */
export function webhookRoutes({ webhooks, publisher }: WebhookRoutesDeps): Hono {
  // The answer is the same, and takes as long, when there is no such site or webhook.
  const nobodysSecret = newWebhookSecret();
  const routes = new Hono();
  routes.post(
    '/webhooks/github/:site',
    limitAtOnce(),
    bodyLimit({ maxSize: MAX_BODY_BYTES }),
    async (c) => {
      const site = c.req.param('site') as SiteName;
      const body = Buffer.from(await c.req.arrayBuffer());
      const secret = webhooks.of(site)?.secret ?? nobodysSecret;
      if (!isSigned(body, secret, c.req.header('x-hub-signature-256') ?? '')) {
        return c.text('The signature does not fit.', 401);
      }
      if (!c.req.header('content-type')?.startsWith('application/json')) {
        return c.text('Set the content type of the webhook to application/json.', 415);
      }
      webhooks.heard(site);
      const event = c.req.header('x-github-event');
      if (event === 'ping') return c.text('SiteWomp hears you.');
      if (event !== 'push') return c.text('SiteWomp needs only the push event.');
      const push = parsePush(body);
      if (push === undefined) return c.text('This is not a push.', 400);
      if (push.ref !== `refs/heads/${push.repository.default_branch}`) {
        return c.text('Only a push to the main branch updates the site.');
      }
      // GitHub waits ten seconds for an answer, and an update can take longer.
      void publisher
        .takePush(site, push.after)
        .catch((error: unknown) => log.error(`A push to ${site} could not be taken in`, error));
      return c.text('SiteWomp brings in what is new.', 202);
    },
  );
  return routes;
}

function limitAtOnce(): MiddlewareHandler {
  let count = 0;
  return async (c, next) => {
    if (count >= MAX_AT_ONCE) return c.text('Too much at once. Send it again later.', 503);
    count++;
    try {
      return await next();
    } finally {
      count--;
    }
  };
}

/** Compares in the same time wherever the first difference is, which would help someone who guesses. */
function isSigned(body: Buffer, secret: string, signature: string): boolean {
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(body).digest('hex')}`);
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function parsePush(body: Buffer): z.infer<typeof pushSchema> | undefined {
  try {
    return pushSchema.parse(JSON.parse(body.toString('utf8')));
  } catch {
    return undefined;
  }
}
