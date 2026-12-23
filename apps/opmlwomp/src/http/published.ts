import type { AppCaller, AppCallerEnv, OidcEnv, SignedInUser } from '@wompland/oidc-client';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';

import type { List } from '../db/lists.ts';
import { listPath } from '../list-path.ts';
import { writeOpml } from '../opml/write-opml.ts';
import { ownerId, type OwnerId } from '../owner.ts';
import { wompsReading } from '../sharing.ts';
import type { AppDeps, SignIn } from './app.ts';

/**
 * How long readers may remember a redirect. They could keep one forever, but someone
 * else may take the old username.
 */
const REDIRECT_MAX_AGE_SECONDS = 24 * 60 * 60;

/** Tells a womp whose private list it got, so that it shows the list to nobody else. */
export const OWNER_HEADER = 'Wompland-Owner';

interface PublishedEnv {
  Variables: OidcEnv['Variables'] & {
    /** The womp whose token came with the request. */
    caller?: AppCaller;
  };
}
type PublishedContext = Context<PublishedEnv, string>;

/**
 * Everyone's lists as OPML, at `/l/<username>/<slug>.opml`. A public one is open to anyone. A
 * private one is there for its owner and the womps it is shared with, and for anyone else it is
 * like one that does not exist. The owner's id and earlier usernames redirect to the current one.
 */
export function publishedRoutes(deps: AppDeps): Hono<PublishedEnv> {
  const {
    store: { lists, usernames },
    rssCloud,
    signIn,
  } = deps;

  /** Whether the request comes from the owner of a private list, or a womp it is shared with. */
  async function mayRead(c: PublishedContext, list: List | undefined): Promise<boolean> {
    const { caller } = c.var;
    if (caller !== undefined) {
      return (
        list !== undefined &&
        wompsReading(list, deps).some(({ clientId }) => clientId === caller.clientId)
      );
    }
    // Asked for a missing list too, so that a private one does not take longer to answer.
    const person = await personAsking(c, signIn);
    return list !== undefined && list.owner === person;
  }

  /** Answers 404 for a private list in the same way as for one that does not exist. */
  async function answerPrivately(c: PublishedContext, list: List | undefined): Promise<Response> {
    c.header('Cache-Control', 'private, no-store');
    const isReader = await mayRead(c, list);
    if (list === undefined || !isReader) return c.text('There is no list here.', 404);
    if (c.var.caller !== undefined) c.header(OWNER_HEADER, list.owner);
    return sendOpml(c, list);
  }

  function sendOpml(c: PublishedContext, list: List, pleaseNotifyUrl?: string): Response {
    const { createdAt: created, updatedAt: modified } = list;
    return c.body(writeOpml(lists.contentsOf(list), { created, modified, pleaseNotifyUrl }), 200, {
      'Content-Type': 'text/x-opml; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
  }

  const routes = new Hono<PublishedEnv>();
  routes.get('/l/:owner/:file{[^/]+\\.opml}', cors(), readToken(signIn), async (c) => {
    const name = c.req.param('owner');
    const owner = usernames.ownerNamed(name);
    const list = lists.findBySlug(owner, c.req.param('file').slice(0, -'.opml'.length));
    if (list === undefined || list.isPrivate) return answerPrivately(c, list);
    const publicName = usernames.publicNameOf(owner);
    // A womp does not follow a redirect with its token.
    if (name !== publicName && c.var.caller === undefined) {
      c.header('Cache-Control', `public, max-age=${REDIRECT_MAX_AGE_SECONDS}`);
      return c.redirect(listPath(publicName, list.slug), 301);
    }
    if (rssCloud !== undefined) {
      c.header('Link', rssCloud.linkHeader(listPath(publicName, list.slug)));
    }
    c.header('Cache-Control', 'no-cache');
    return sendOpml(c, list, rssCloud?.pleaseNotifyUrl);
  });
  return routes;
}

/**
 * Learns which womp asks when a token comes with the request, and refuses a token that is not
 * good whatever the address, so the answer says nothing about the list.
 */
function readToken(signIn: SignIn | undefined): MiddlewareHandler<PublishedEnv> {
  const mayReadShared = signIn?.requireAppToken('opmlwomp.shared-lists.read');
  return (c, next) => {
    c.header('Vary', 'Authorization');
    const hasToken = /^Bearer\b/i.test(c.req.header('authorization') ?? '');
    return mayReadShared === undefined || !hasToken
      ? next()
      : mayReadShared(c as unknown as Context<AppCallerEnv, string>, next);
  };
}

/** The person signed in to OpmlWomp in this browser. */
async function personAsking(
  c: PublishedContext,
  signIn: SignIn | undefined,
): Promise<OwnerId | undefined> {
  // `requireUser` alone would send anyone else to sign in.
  if (signIn === undefined || !(await signIn.signedIn(c))) return undefined;
  await signIn.requireUser(c, () => Promise.resolve());
  const user = c.get('user') as SignedInUser | undefined;
  return user && ownerId(user.sub);
}
