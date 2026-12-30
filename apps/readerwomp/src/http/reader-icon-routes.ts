import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import type { FeedIcon } from '../rivers.ts';
import { DAY_MS, MINUTE_MS } from '../time.ts';
import { letterIcon } from '../ui/letter-icon.ts';
import type { AppDeps } from './app.ts';
import { personOf } from './person-context.ts';
import { id } from './reader-request.ts';

const ICON_MAX_AGE_SECONDS = {
  image: DAY_MS / 1000,
  none: DAY_MS / 1000,
  unknown: (5 * MINUTE_MS) / 1000,
};

export function readerIconRoutes({ store, icons }: AppDeps): Hono<OidcEnv> {
  const { posts, setups } = store;
  const routes = new Hono<OidcEnv>();

  /** The icon of a feed the person has, or a letter in its place. */
  routes.get('/icons/:feed', async (c) => {
    const person = personOf(c);
    const feedId = id.optional().catch(undefined).parse(c.req.param('feed'));
    const feed = feedId === undefined ? undefined : posts.feed(person, feedId);
    if (feed === undefined) return c.notFound();
    const { connection } = setups.of(person);
    const icon: FeedIcon =
      connection === undefined ? { kind: 'unknown' } : await icons.of(connection, feed.url);
    c.header('Cache-Control', `private, max-age=${ICON_MAX_AGE_SECONDS[icon.kind]}`);
    c.header('X-Content-Type-Options', 'nosniff');
    // The bytes are a stranger's, so a browser may show them as this image and do nothing else.
    c.header('Content-Security-Policy', "default-src 'none'; sandbox");
    if (icon.kind === 'image') return c.body(icon.bytes, 200, { 'Content-Type': icon.type });
    return c.body(letterIcon(feed), 200, { 'Content-Type': 'image/svg+xml' });
  });

  return routes;
}
