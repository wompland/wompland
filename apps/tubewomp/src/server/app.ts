import { serveStatic } from '@hono/node-server/serve-static';
import type { OidcClient, OidcEnv, SignedInUser } from '@wompland/oidc-client';
import type { RssCloud } from '@wompland/rsscloud';
import { requestSpans } from '@wompland/telemetry';
import { Hono } from 'hono';
import type { ApiEnv } from './api.ts';
import { apiRoutes } from './api.ts';
import { errorResponse } from './errors.ts';
import { homepage } from './home.ts';
import { publishedRoutes } from './published.ts';
import type { Runner } from './runner.ts';
import { sharedRoutes } from './shared.ts';
import type { OwnerId, Store } from './store.ts';
import { LOCAL_OWNER, ownerId } from './store.ts';

/** The part of the sign-in client the app uses. */
export type SignIn = Pick<
  OidcClient,
  'routes' | 'requireUser' | 'signedIn' | 'appUrl' | 'requirePersonTokenOrAccessToken'
>;

export interface AppOptions {
  store: Store;
  runner: Runner;
  /** When set, the admin and /api need a signed-in, allowed user. */
  signIn?: SignIn | undefined;
  /** Names the hub that tells readers when a published OPML list changes. */
  rssCloud?: RssCloud | undefined;
  /** Shown on the homepage, so site owners can match it to their logs. */
  userAgent: string;
  /** The built admin, served at /. */
  adminDir?: string | undefined;
}

export function createApp(options: AppOptions): Hono<OidcEnv & ApiEnv> {
  const app = new Hono<OidcEnv & ApiEnv>();
  app.use(requestSpans());
  app.onError(errorResponse);
  app.get('/health', (c) => c.text('ok'));
  app.route('/p', publishedRoutes(options));
  const admin =
    options.adminDir === undefined ? undefined : serveStatic({ root: options.adminDir });
  // Other womps show this icon in their app menus.
  if (admin !== undefined) app.get('/favicon.svg', admin);
  // Registered after the routes above, which answer first, so they stay public.
  const { signIn } = options;
  if (signIn !== undefined) {
    app.route('/shared', sharedRoutes(options.store, signIn));
    app.route('/', signIn.routes);
    app.get('/', homepage(signIn, options.userAgent));
    app.use('*', signIn.requireUser);
  }
  app.use('/api/*', async (c, next) => {
    c.set('owner', signIn === undefined ? LOCAL_OWNER : signedInOwner(options.store, c.var.user));
    await next();
  });
  app.route('/api', apiRoutes(options.store, options.runner));
  if (admin !== undefined) app.use('*', admin);
  return app;
}

/** Who is asking. Their username comes along with each request, which is how renames reach TubeWomp. */
function signedInOwner(store: Store, user: SignedInUser): OwnerId {
  const owner = ownerId(user.sub);
  if (user.username !== undefined) store.recordUsername(owner, user.username, user.confirmedAt);
  return owner;
}
