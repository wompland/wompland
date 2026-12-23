import { Hono, type Context } from 'hono';

import type { IconImage } from '../icons/image.ts';
import { sendError } from './api.ts';
import type { AppDeps } from './app.ts';

/** An icon rarely changes, and a feed's address stays the same when it does. */
const CACHE_CONTROL = 'public, max-age=86400';

/**
 * `/api/icon?url=<feed URL>`: the icon of a feed's site, kept by River, so a page that
 * shows it tells no other service what someone reads. The answer is
 * - 200 with the image,
 * - 204 when the site has none,
 * - 202 when River does not know yet, and
 * - 404 for a feed that is on no list.
 */
export function iconRoutes({ store }: AppDeps): Hono {
  /** The one place that decides who may see a feed's icon: anyone, once a river has the feed. */
  const mayShow = (feedUrl: string) => store.feeds.isListed(feedUrl);

  return new Hono().get('/api/icon', (c) => {
    const url = c.req.query('url');
    if (!url) return sendError(c, 400, 'The url parameter is required.');
    const feedUrl = store.feedAliases.canonical(url);
    if (!mayShow(feedUrl)) return sendError(c, 404, 'No river here has that feed.');
    const icon = store.icons.forFeed(feedUrl);
    if (icon.kind === 'image') return sendImage(c, icon.image);
    if (icon.kind === 'unknown') return sendError(c, 202, 'The icon is not known yet.');
    c.header('Cache-Control', CACHE_CONTROL);
    return c.body(null, 204);
  });
}

/** The bytes are a stranger's, so a browser may show them as this image and do nothing else. */
function sendImage(c: Context, { type, bytes }: IconImage): Response {
  c.header('Content-Type', type);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Content-Security-Policy', "default-src 'none'; sandbox");
  c.header('Cache-Control', CACHE_CONTROL);
  return c.body(new Uint8Array(bytes));
}
