import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

import { withoutNullish } from '../records.ts';
import type { AppDeps } from './app.ts';
import { riverView, sectionRiver } from './river.ts';

const DEFAULT_MAX_ITEMS = 20;
const MAX_ITEMS_CAP = 100;

/**
 * The read-only FeedLand calls that blogroll.js and riverviewer.js make, and River's
 * own river for `<river-river>`.
 */
export function apiRoutes(deps: AppDeps): Hono {
  const api = new Hono();
  api.use('/get*', cors());
  api.use('/api/*', cors());
  api.get(
    '/api/river',
    listEndpoint(deps, (url) =>
      riverView({
        items: deps.store.items.riverRows(url, riverSince(deps), deps.config.riverMaxItems),
        feeds: deps.store.feeds.forList(url),
      }),
    ),
  );
  api.get(
    '/getfeedlistfromopml',
    listEndpoint(deps, (url) => feedList(deps, url)),
  );
  const riverEndpoint = listEndpoint(deps, (url) => river(deps, url));
  api.get('/getriverfromopml', riverEndpoint);
  // FeedLand's api.js asks for `getriver` instead when the list URL doesn't end in
  // ".opml", adding a screenname and sign-in params, which mean nothing here.
  api.get('/getriver', riverEndpoint);
  api.get('/getfeed', feedEndpoint(deps, getFeed));
  api.get('/getfeeditems', feedEndpoint(deps, getFeedItems));
  return api;
}

type Handler = (c: Context) => Promise<Response> | Response;

function listEndpoint(deps: AppDeps, build: (opmlUrl: string) => unknown): Handler {
  return (c) => {
    const url = c.req.query('url');
    if (!url) return fail(c, 400, 'The url parameter is required.');
    if (!deps.whitelist().byUrl.has(url))
      return fail(c, 403, 'This server does not serve that OPML list.');
    return ok(c, build(url));
  };
}

function feedEndpoint(
  deps: AppDeps,
  handle: (deps: AppDeps, c: Context, feedUrl: string) => Response,
): Handler {
  return (c) => {
    const url = c.req.query('url');
    if (!url) return fail(c, 400, 'The url parameter is required.');
    return handle(deps, c, url);
  };
}

function feedList(deps: AppDeps, opmlUrl: string) {
  return {
    head: deps.store.lists.get(opmlUrl)?.head ?? {},
    feedlist: deps.store.feeds.forList(opmlUrl).map(withoutNullish),
  };
}

const riverSince = (deps: AppDeps): string =>
  new Date(Date.now() - deps.config.riverMaxAgeMs).toISOString();

function riverItems(deps: AppDeps, opmlUrl: string) {
  return deps.store.items.forRiver(opmlUrl, riverSince(deps), deps.config.riverMaxItems);
}

function river(deps: AppDeps, opmlUrl: string) {
  return {
    feeds: sectionRiver(riverItems(deps, opmlUrl)),
    metadata: { cachekey: opmlUrl, feedUrlList: deps.store.lists.feedUrls(opmlUrl) },
  };
}

function getFeed(deps: AppDeps, c: Context, feedUrl: string): Response {
  const feed = deps.store.feeds.get(feedUrl);
  // FeedLand answers an unknown feed with exactly this 500.
  if (!feed) return fail(c, 500, 'The feed is not in the database.');
  return ok(c, withoutNullish(feed));
}

function getFeedItems(deps: AppDeps, c: Context, feedUrl: string): Response {
  if (!deps.store.feeds.get(feedUrl)) return fail(c, 404, 'The feed is not in the database.');
  return ok(c, deps.store.items.forFeed(feedUrl, parseMaxItems(c.req.query('maxItems'))));
}

function parseMaxItems(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return DEFAULT_MAX_ITEMS;
  return Math.min(n, MAX_ITEMS_CAP);
}

function ok(c: Context, body: unknown): Response {
  c.header('Cache-Control', 'public, max-age=60');
  return c.json(body);
}

function fail(c: Context, status: ContentfulStatusCode, message: string): Response {
  c.header('Cache-Control', 'no-store');
  return c.json({ message }, status);
}
