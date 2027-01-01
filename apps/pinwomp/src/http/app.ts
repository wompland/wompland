import { serveStatic } from '@hono/node-server/serve-static';
import type { OidcClient, OidcEnv } from '@wompland/oidc-client';
import { log, requestSpans } from '@wompland/telemetry';
import { Hono, type MiddlewareHandler } from 'hono';
import { etag } from 'hono/etag';
import { HTTPException } from 'hono/http-exception';

import type { Config } from '../config.ts';
import type { Store } from '../db/store.ts';
import { LOCAL_OWNER, ownerId } from '../owner.ts';
import type { ReadPageDetails } from '../page-details.ts';
import { homePage } from '../ui/home.ts';
import type { ManageEnv } from './manage-request.ts';
import { manageRoutes } from './manage.ts';
import { answerAgent } from './mcp.ts';
import { HOMEPAGE_CSP, setPageHeaders } from './page-headers.ts';

/** The part of the sign-in client the app uses. */
export type SignIn = Pick<
  OidcClient,
  'routes' | 'requireUser' | 'signedIn' | 'requireAgentToken' | 'connectsWomps'
>;

export interface AppDeps {
  store: Store;
  config: Config;
  readPageDetails: ReadPageDetails;
  /** When set, pins are for a signed-in, allowed person. Without it, everyone shares the same pins. */
  signIn?: SignIn | undefined;
  /** The built style sheet, scripts and brand files, served at /. */
  assetsDir?: string | undefined;
}

type AppEnv = OidcEnv & ManageEnv;

export function createApp(deps: AppDeps): Hono<AppEnv> {
  const { store, config, signIn, assetsDir } = deps;
  const app = new Hono<AppEnv>();
  app.use(requestSpans());
  app.get('/healthz', (c) => c.text('ok'));
  app.use(etag());
  if (assetsDir !== undefined) app.use(serveStatic({ root: assetsDir }));
  // Everything above answers first, so it stays public.
  if (signIn !== undefined) {
    app.route('/', signIn.routes);
    app.get('/', homepage(signIn, config.userAgent));
    if (signIn.connectsWomps) {
      app.all('/mcp', signIn.requireAgentToken(), (c) =>
        answerAgent(c.req.raw, c.var.caller, store),
      );
    }
    app.use(signIn.requireUser);
  }
  app.use(async (c, next) => {
    c.set('owner', signIn === undefined ? LOCAL_OWNER : ownerId(c.var.user.sub));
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
 * Answers `/` for anyone who is not signed in with a page that says what PinWomp is. Site owners
 * land here from the link in its user agent. Everyone else goes on to their pins.
 */
function homepage(signIn: SignIn, userAgent: string): MiddlewareHandler {
  return async (c, next) => {
    if (await signIn.signedIn(c)) return next();
    setPageHeaders(c, HOMEPAGE_CSP);
    return c.html(homePage(userAgent));
  };
}
