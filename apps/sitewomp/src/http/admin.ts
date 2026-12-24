import { serveStatic } from '@hono/node-server/serve-static';
import type { OidcClient, OidcEnv } from '@wompland/oidc-client';
import { log, requestSpans } from '@wompland/telemetry';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';

import type { Config } from '../config.ts';
import { homePage } from '../ui/home.ts';
import { HOMEPAGE_CSP, setPageHeaders } from './page-headers.ts';
import { siteRoutes, type SiteRoutesDeps } from './site-routes.ts';

const MAX_BODY_BYTES = 16 * 1024;

/** The part of the sign-in client the admin uses. */
export type SignIn = Pick<OidcClient, 'routes' | 'requireUser' | 'signedIn'>;

export interface AdminDeps extends SiteRoutesDeps {
  config: Pick<Config, 'signIn'>;
  signIn: SignIn;
  /** The built style sheet, script and brand files, served at /. */
  assetsDir?: string | undefined;
}

export function createAdmin(deps: AdminDeps): Hono<OidcEnv> {
  const { config, signIn, assetsDir } = deps;
  const app = new Hono<OidcEnv>();
  app.use(requestSpans());
  if (assetsDir !== undefined) app.use(serveStatic({ root: assetsDir }));
  // Everything above answers first, so it stays public.
  app.route('/', signIn.routes);
  app.get('/', async (c, next) => {
    if (await signIn.signedIn(c)) return next();
    setPageHeaders(c, HOMEPAGE_CSP);
    return c.html(homePage());
  });
  app.use(signIn.requireUser);
  app.use(
    csrf({ origin: new URL(config.signIn.appUrl).origin }),
    bodyLimit({ maxSize: MAX_BODY_BYTES }),
  );
  app.route('/', siteRoutes(deps));
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    log.error(`${c.req.method} ${c.req.path} failed`, error);
    return c.text('Internal server error.', 500);
  });
  return app;
}
