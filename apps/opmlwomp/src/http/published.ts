import { Hono } from 'hono';
import { cors } from 'hono/cors';

import { listPath } from '../list-path.ts';
import { writeOpml } from '../opml/write-opml.ts';
import type { AppDeps } from './app.ts';

/**
 * How long readers may remember a redirect. They could keep one forever, but someone
 * else may take the old username.
 */
const REDIRECT_MAX_AGE_SECONDS = 24 * 60 * 60;

/**
 * Everyone's lists as OPML, at `/l/<username>/<slug>.opml`, open to anyone. The
 * owner's id and earlier usernames redirect to the current one.
 */
export function publishedRoutes({
  store: { lists, usernames },
  rssCloud,
}: Pick<AppDeps, 'store' | 'rssCloud'>): Hono {
  return new Hono().get('/l/:owner/:file{[^/]+\\.opml}', cors(), (c) => {
    const name = c.req.param('owner');
    const owner = usernames.ownerNamed(name);
    const list = lists.findBySlug(owner, c.req.param('file').slice(0, -'.opml'.length));
    if (list === undefined) return c.text('There is no list here.', 404);
    const publicName = usernames.publicNameOf(owner);
    if (name !== publicName) {
      c.header('Cache-Control', `public, max-age=${REDIRECT_MAX_AGE_SECONDS}`);
      return c.redirect(listPath(publicName, list.slug), 301);
    }
    const opml = writeOpml(
      { title: list.title, subscriptions: lists.feedsOf(list) },
      {
        created: list.createdAt,
        modified: list.updatedAt,
        pleaseNotifyUrl: rssCloud?.pleaseNotifyUrl,
      },
    );
    if (rssCloud !== undefined) c.header('Link', rssCloud.linkHeader(listPath(name, list.slug)));
    return c.body(opml, 200, {
      'Content-Type': 'text/x-opml; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
  });
}
