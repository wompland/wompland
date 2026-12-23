import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

import type { Viewer } from '../db/store.ts';
import { withoutNullish } from '../records.ts';
import type { AppDeps } from './app.ts';
import { askedFolder } from './folder.ts';
import { riverView, sectionRiver } from './river.ts';
import { seenBy } from './viewer.ts';

const DEFAULT_MAX_ITEMS = 20;
const MAX_ITEMS_CAP = 100;

/**
 * The read-only FeedLand calls that blogroll.js and riverviewer.js make, and River's
 * own river for `<river-river>`. A list or feed that only private rivers use is there for
 * their owners, and for anyone else it is like one that RiverWomp does not have.
 */
export function apiRoutes(deps: AppDeps): Hono {
  const api = new Hono();
  api.use('/get*', cors());
  api.use('/api/*', cors());
  api.get(
    '/api/river',
    listEndpoint(deps, (c, url) => getRiver(deps, c, url)),
  );
  api.get(
    '/getfeedlistfromopml',
    listEndpoint(deps, (c, url) => sendJson(c, feedListBody(deps, url))),
  );
  const riverEndpoint = listEndpoint(deps, (c, url) => sendJson(c, riverBody(deps, url)));
  api.get('/getriverfromopml', riverEndpoint);
  // FeedLand's api.js asks for `getriver` instead when the list URL doesn't end in
  // ".opml", adding a screenname and sign-in params, which mean nothing here.
  api.get('/getriver', riverEndpoint);
  api.get(
    '/getfeed',
    feedEndpoint(deps, 500, (c, feedUrl, viewer) => {
      const feed = deps.store.feeds.get(feedUrl, viewer);
      if (!feed) throw new Error(`The feed ${feedUrl} is on a list and not stored`);
      return sendJson(c, withoutNullish(feed));
    }),
  );
  api.get(
    '/getfeeditems',
    feedEndpoint(deps, 404, (c, feedUrl) =>
      sendJson(c, deps.store.items.forFeed(feedUrl, parseMaxItems(c.req.query('maxItems')))),
    ),
  );
  return api;
}

type Handler = (c: Context) => Promise<Response> | Response;

function listEndpoint(deps: AppDeps, answer: (c: Context, opmlUrl: string) => Response): Handler {
  return async (c) => {
    const url = c.req.query('url');
    if (!url) return sendError(c, 400, 'The url parameter is required.');
    const { visibility } = deps.store;
    const seen = await seenBy(c, deps, (viewer) => visibility.maySeeList(url, viewer) || undefined);
    if (!seen) return sendError(c, 403, 'This server does not serve that OPML list.');
    return answer(c, url);
  };
}

function feedEndpoint(
  deps: AppDeps,
  /** What to answer about a feed that is not there: FeedLand's two calls differ. */
  missing: 404 | 500,
  handle: (c: Context, feedUrl: string, viewer: Viewer) => Response,
): Handler {
  return async (c) => {
    const url = c.req.query('url');
    if (!url) return sendError(c, 400, 'The url parameter is required.');
    const { visibility } = deps.store;
    const seen = await seenBy(c, deps, (viewer) => visibility.visibleFeed(url, viewer));
    if (!seen) return sendError(c, missing, 'The feed is not in the database.');
    return handle(c, seen.shown, seen.viewer);
  };
}

function getRiver({ store, config }: AppDeps, c: Context, opmlUrl: string): Response {
  const folder = askedFolder(c);
  if (folder !== undefined && !store.lists.folders(opmlUrl).some(({ title }) => title === folder))
    return sendError(c, 404, 'This list has no folder with that name.');
  return sendJson(
    c,
    riverView({
      items: store.items.riverRows(opmlUrl, config.riverMaxItems, folder),
      feeds: store.feeds.forList(opmlUrl),
    }),
  );
}

/** What `/getfeedlistfromopml` answers. */
export function feedListBody(deps: AppDeps, opmlUrl: string) {
  return {
    head: deps.store.lists.get(opmlUrl)?.head ?? {},
    feedlist: deps.store.feeds.forList(opmlUrl).map(withoutNullish),
  };
}

function riverItems(deps: AppDeps, opmlUrl: string) {
  return deps.store.items.forRiver(opmlUrl, deps.config.riverMaxItems);
}

/** What `/getriverfromopml` answers. */
export function riverBody(deps: AppDeps, opmlUrl: string) {
  return {
    feeds: sectionRiver(riverItems(deps, opmlUrl)),
    metadata: { cachekey: opmlUrl, feedUrlList: deps.store.lists.feedUrls(opmlUrl) },
  };
}

function parseMaxItems(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return DEFAULT_MAX_ITEMS;
  return Math.min(n, MAX_ITEMS_CAP);
}

export function sendJson(c: Context, body: unknown): Response {
  c.header('Cache-Control', 'public, max-age=60');
  return c.json(body);
}

export function sendError(c: Context, status: ContentfulStatusCode, message: string): Response {
  c.header('Cache-Control', 'no-store');
  return c.json({ message }, status);
}
