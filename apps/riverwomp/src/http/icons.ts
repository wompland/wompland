import type { PersonCallerEnv } from '@wompland/oidc-client';
import { Hono, type Context, type MiddlewareHandler } from 'hono';

import type { IconImage } from '../icons/image.ts';
import { sendError } from './api.ts';
import type { AppDeps, SignIn } from './app.ts';
import { seenBy } from './viewer.ts';

/** An icon rarely changes, and a feed's address stays the same when it does. */
const CACHING = 'max-age=86400';

/**
 * `/api/icon?url=<feed URL>`: the icon of a feed's site, kept by River, so a page that
 * shows it tells no other service what someone reads. The answer is
 * - 200 with the image,
 * - 204 when the site has none,
 * - 202 when River does not know yet, and
 * - 404 for a feed that is on no list the caller may see.
 *
 * The icon of a feed that only private rivers have is for their owners, and for a womp with
 * a token to read an owner's rivers.
 */
export function iconRoutes(deps: AppDeps): Hono {
  const { icons, visibility } = deps.store;
  return new Hono().get('/api/icon', readToken(deps.signIn), async (c) => {
    const url = c.req.query('url');
    if (!url) return sendError(c, 400, 'The url parameter is required.');
    const seen = await seenBy(c, deps, (viewer) => visibility.visibleFeed(url, viewer));
    if (!seen) return sendError(c, 404, 'No river here has that feed.');
    const icon = icons.forFeed(seen.shown);
    if (icon.kind === 'unknown') return sendError(c, 202, 'The icon is not known yet.');
    c.header('Cache-Control', `${seen.viewer === undefined ? 'public' : 'private'}, ${CACHING}`);
    return icon.kind === 'image' ? sendImage(c, icon.image) : c.body(null, 204);
  });
}

/**
 * Learns whom a womp asks for when a token comes with the request. It refuses a token that is
 * not good whatever the feed, so the answer says nothing about the feed.
 */
function readToken(signIn: SignIn | undefined): MiddlewareHandler {
  const mayReadRivers = signIn?.requirePersonToken('riverwomp.rivers.read');
  return (c, next) => {
    c.header('Vary', 'Authorization');
    const hasToken = /^Bearer\b/i.test(c.req.header('authorization') ?? '');
    return mayReadRivers === undefined || !hasToken
      ? next()
      : mayReadRivers(c as Context<PersonCallerEnv, string>, next);
  };
}

/** The bytes are a stranger's, so a browser may show them as this image and do nothing else. */
function sendImage(c: Context, { type, bytes }: IconImage): Response {
  c.header('Content-Type', type);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Content-Security-Policy', "default-src 'none'; sandbox");
  return c.body(new Uint8Array(bytes));
}
