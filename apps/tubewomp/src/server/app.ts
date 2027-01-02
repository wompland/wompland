import { serveStatic } from '@hono/node-server/serve-static';
import type { OidcClient, OidcEnv, SignedInUser } from '@wompland/oidc-client';
import type { RssCloud } from '@wompland/rsscloud';
import { requestSpans } from '@wompland/telemetry';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { csrf } from 'hono/csrf';
import { secureHeaders } from 'hono/secure-headers';
import type { ApiEnv } from './api.ts';
import { apiRoutes } from './api.ts';
import { errorResponse } from './errors.ts';
import { homepage } from './home.ts';
import { publishedRoutes } from './published.ts';
import type { Runner } from './runner.ts';
import { sharedRoutes } from './shared.ts';
import type { OwnerId, Store } from './store.ts';
import { LOCAL_OWNER, ownerId } from './store.ts';

/** Room for a pipe with documents pasted into its blocks. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;

/** The part of the sign-in client the app uses. */
export type SignIn = Pick<
  OidcClient,
  'routes' | 'requireUser' | 'signedIn' | 'appUrl' | 'requirePersonToken'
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
  app.use(
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: 'A pipe can be up to 4 MB.' }, 413),
    }),
  );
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
  }
  // After the sign-in pages, whose inline styles it would block.
  app.use(pageHeaders);
  if (signIn !== undefined) {
    app.get('/', homepage(signIn, options.userAgent), signIn.requireUser);
  }
  // The built files are the same for everyone, and the homepage uses some of them.
  if (admin !== undefined) app.use('*', admin);
  if (signIn !== undefined) app.use('*', signIn.requireUser);
  // Behind a proxy the server does not see its own public address.
  app.use('/api/*', csrf(signIn && { origin: new URL(signIn.appUrl).origin }));
  app.use('/api/*', async (c, next) => {
    c.set('owner', signIn === undefined ? LOCAL_OWNER : signedInOwner(options.store, c.var.user));
    await next();
  });
  app.route('/api', apiRoutes(options.store, options.runner));
  return app;
}

/** What the admin and the homepage may load, and who may frame them. */
const pageHeaders = secureHeaders({
  xFrameOptions: 'DENY',
  // Not no-referrer: browsers then send `Origin: null` on form posts, which the CSRF check refuses.
  referrerPolicy: 'same-origin',
  // Whoever runs the proxy decides whether the address is only for HTTPS.
  strictTransportSecurity: false,
  contentSecurityPolicy: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'"],
    // Vite inlines small fonts and icons as data: URLs; the app menu shows the logos of other womps.
    fontSrc: ["'self'", 'data:'],
    imgSrc: ["'self'", 'https:', 'data:'],
    objectSrc: ["'none'"],
    baseUri: ["'none'"],
    frameAncestors: ["'none'"],
    // No form-action: signing out redirects on to AuthWomp.
  },
});

/** Who is asking. Their username comes along with each request, which is how renames reach TubeWomp. */
function signedInOwner(store: Store, user: SignedInUser): OwnerId {
  const owner = ownerId(user.sub);
  if (user.username !== undefined) store.recordUsername(owner, user.username, user.confirmedAt);
  return owner;
}
