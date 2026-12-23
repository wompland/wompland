import { serveStatic } from '@hono/node-server/serve-static';
import type { OidcClient, OidcEnv } from '@wompland/oidc-client';
import { log, requestSpans } from '@wompland/telemetry';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';

import type { Config } from '../config.ts';
import type { Store } from '../db/store.ts';
import type { FeedIcons } from '../feed-icons.ts';
import type { Following } from '../following.ts';
import type { OpmlLists } from '../opml-lists.ts';
import type { Syncs } from '../syncs.ts';
import { homePage } from '../ui/home.ts';
import { HOMEPAGE_CSP, setPageHeaders } from './page-headers.ts';
import { personRoutes } from './person-routes.ts';
import { readerRoutes } from './reader-routes.ts';

const MAX_BODY_BYTES = 16 * 1024;

/** The part of the sign-in client the app uses. */
export type SignIn = Pick<OidcClient, 'routes' | 'requireUser' | 'signedIn'>;

export interface AppDeps {
  store: Store;
  config: Pick<Config, 'signIn' | 'opmlWompUrl' | 'riverWompUrl'>;
  signIn: SignIn;
  opmlLists: OpmlLists;
  following: Pick<Following, 'start' | 'end'>;
  syncs: Pick<Syncs, 'sync'>;
  icons: FeedIcons;
  /** The built style sheet, script and brand files, served at /. */
  assetsDir?: string | undefined;
}

export function createApp(deps: AppDeps): Hono<OidcEnv> {
  const { config, signIn, assetsDir } = deps;
  const app = new Hono<OidcEnv>();
  app.use(requestSpans());
  app.get('/healthz', (c) => c.text('ok'));
  if (assetsDir !== undefined) app.use(serveStatic({ root: assetsDir }));
  // Everything above answers first, so it stays public.
  app.route('/', signIn.routes);
  app.get('/', homepage(signIn));
  app.use(signIn.requireUser);
  app.use(
    csrf({ origin: new URL(config.signIn.appUrl).origin }),
    bodyLimit({ maxSize: MAX_BODY_BYTES }),
  );
  app.route('/', readerRoutes(deps));
  app.route('/', personRoutes(deps));
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    log.error(`${c.req.method} ${c.req.path} failed`, error);
    return c.text('Internal server error.', 500);
  });
  return app;
}

/** Answers `/` for anyone who is not signed in with a page that says what ReaderWomp is. */
function homepage(signIn: SignIn): MiddlewareHandler {
  return async (c, next) => {
    if (await signIn.signedIn(c)) return next();
    setPageHeaders(c, HOMEPAGE_CSP);
    return c.html(homePage());
  };
}
