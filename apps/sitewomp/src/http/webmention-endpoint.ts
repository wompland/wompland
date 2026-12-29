import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import type { WebmentionInbox } from '../db/webmentions.ts';
import { SiteProblem } from '../site-problem.ts';
import type { SiteName } from '../site.ts';
import { WEBMENTION_PATH } from '../webmentions/moderation.ts';
import { TooManyWebmentions, type WebmentionReceiver } from '../webmentions/receiver.ts';
import { formText } from './form-text.ts';

/** Room for two long addresses. */
const MAX_BODY_BYTES = 16 * 1024;
const RETRY_AFTER_SECONDS = '600';

export interface WebmentionEndpointDeps {
  inbox: WebmentionInbox;
  receiver: WebmentionReceiver;
}

/** Answers what someone sends to a site. */
export type TakeWebmention = (request: Request, site: SiteName) => Response | Promise<Response>;

/** Whether a request to the address of a site is for the endpoint and not for its files. */
export const isWebmention = ({ method }: Request, { pathname }: URL) =>
  method === 'POST' && pathname === WEBMENTION_PATH;

/** Where other sites say that they link to a page. Nobody is signed in here. */
export function webmentionEndpoint({ inbox, receiver }: WebmentionEndpointDeps): TakeWebmention {
  const app = new Hono<{ Bindings: { site: SiteName } }>();
  app.post(WEBMENTION_PATH, bodyLimit({ maxSize: MAX_BODY_BYTES }), async (c) => {
    const { site } = c.env;
    if (!inbox.isOpen(site)) return c.text('This site takes no webmentions.\n', 404);
    try {
      receiver.receive(site, await formText(c, 'source'), await formText(c, 'target'));
    } catch (error) {
      if (error instanceof SiteProblem) return c.text(`${error.message}\n`, 400);
      if (!(error instanceof TooManyWebmentions)) throw error;
      c.header('Retry-After', RETRY_AFTER_SECONDS);
      return c.text('There are too many webmentions now. Send it again later.\n', 503);
    }
    return c.text(
      'Thank you. It will show on the page once the owner of the site approves it.\n',
      202,
    );
  });
  return (request, site) => app.fetch(request, { site });
}
