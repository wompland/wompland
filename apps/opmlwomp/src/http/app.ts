import { serveStatic } from '@hono/node-server/serve-static';
import type { Destination, OidcClient, OidcEnv, SignedInUser } from '@wompland/oidc-client';
import type { Url } from '@wompland/domain';
import type { RssCloud } from '@wompland/rsscloud';
import { log, requestSpans } from '@wompland/telemetry';
import { Hono, type MiddlewareHandler } from 'hono';
import { etag, RETAINED_304_HEADERS } from 'hono/etag';
import { HTTPException } from 'hono/http-exception';

import type { Config } from '../config.ts';
import type { Store } from '../db/store.ts';
import type { Discover } from '../list-editor.ts';
import { LOCAL_OWNER, ownerId, type OwnerId } from '../owner.ts';
import type { Problem } from '../problems.ts';
import type { NotifyWomp } from '../sharing.ts';
import { homePage } from '../ui/home.ts';
import { listApiRoutes } from './list-api.ts';
import type { ManageEnv } from './manage-request.ts';
import { manageRoutes } from './manage.ts';
import { HOMEPAGE_CSP, setPageHeaders } from './page-headers.ts';
import { OWNER_HEADER, publishedRoutes } from './published.ts';
import { sharedRoutes } from './shared.ts';

/** The part of the sign-in client the app uses. */
export type SignIn = Pick<
  OidcClient,
  | 'routes'
  | 'requireUser'
  | 'signedIn'
  | 'requirePersonToken'
  | 'requireAppToken'
  | 'connectsWomps'
  | 'signInGrant'
> & { destination: (address: string) => Pick<Destination, 'forPerson'> };

/** What is wrong with the feeds and lists at these addresses, as far as is known. */
export type FindProblems = (urls: Url[]) => Promise<Problem[]>;

export interface AppDeps {
  store: Store;
  config: Config;
  discover: Discover;
  /** Without it, a list's page says nothing of broken feeds. */
  findProblems?: FindProblems | undefined;
  /** When set, managing lists needs a signed-in, allowed person. Without it, anyone may. */
  signIn?: SignIn | undefined;
  /** Tells readers when a published list changes. Without it, they find out when they next poll. */
  rssCloud?: RssCloud | undefined;
  /** Tells a womp that a list it may read has changed. Without it, the womp finds out when it next polls. */
  notifyWomp?: NotifyWomp | undefined;
  /** The built style sheet, scripts and brand files, served at /. */
  assetsDir?: string | undefined;
}

type AppEnv = OidcEnv & ManageEnv;

export function createApp(deps: AppDeps): Hono<AppEnv> {
  const { store, config, signIn, assetsDir } = deps;
  const app = new Hono<AppEnv>();
  app.use(requestSpans());
  app.get('/healthz', (c) => c.text('ok'));
  // The 304 keeps the CORS header, so a cross-origin caller revalidating by hand can read it,
  // the Link header, so a reader that has the list still finds its hub, and the owner of a
  // private list, which a womp has to check each time.
  app.use(
    etag({
      retainedHeaders: [
        ...RETAINED_304_HEADERS,
        'access-control-allow-origin',
        'link',
        OWNER_HEADER,
      ],
    }),
  );
  app.route('/', publishedRoutes(deps));
  if (assetsDir !== undefined) app.use(serveStatic({ root: assetsDir }));
  // Everything above answers first, so it stays public.
  if (signIn !== undefined) {
    app.route('/', sharedRoutes(deps, signIn));
    app.route('/api/lists', listApiRoutes(deps, signIn));
    app.route('/', signIn.routes);
    app.get('/', homepage(signIn, config.userAgent));
    app.use(signIn.requireUser);
  }
  app.use(async (c, next) => {
    c.set('owner', signIn === undefined ? LOCAL_OWNER : signedInOwner(store, c.var.user));
    await next();
  });
  app.route('/', manageRoutes(deps));
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    log.error(`${c.req.method} ${c.req.path} failed`, error);
    return c.text('Internal server error.', 500);
  });
  return app;
}

/**
 * Answers `/` for anyone who is not signed in with a page that says what OpmlWomp is.
 * Site owners land here from the link in its user agent. Everyone else goes on to
 * their lists.
 */
function homepage(signIn: SignIn, userAgent: string): MiddlewareHandler {
  return async (c, next) => {
    if (await signIn.signedIn(c)) return next();
    setPageHeaders(c, HOMEPAGE_CSP);
    return c.html(homePage(userAgent));
  };
}

/** Who is asking. Their username comes along with each request, which is how renames reach OpmlWomp. */
function signedInOwner(store: Store, user: SignedInUser): OwnerId {
  const owner = ownerId(user.sub);
  if (user.username !== undefined) {
    store.usernames.recordUsername(owner, user.username, user.confirmedAt);
  }
  return owner;
}
