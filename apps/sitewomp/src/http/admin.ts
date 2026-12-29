import { serveStatic } from '@hono/node-server/serve-static';
import type { OidcClient, OidcEnv } from '@wompland/oidc-client';
import { log, requestSpans } from '@wompland/telemetry';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';

import type { Config } from '../config.ts';
import { personIdOf } from '../site.ts';
import { homePage } from '../ui/home.ts';
import { collectionRoutes } from './collection-routes.ts';
import { answerAgent, type AgentDeps } from './mcp.ts';
import { mediaRoutes, type MediaRoutesDeps } from './media-routes.ts';
import { HOMEPAGE_CSP, setPageHeaders } from './page-headers.ts';
import { settingsRoutes } from './settings-routes.ts';
import { siteRoutes, type SiteRoutesDeps } from './site-routes.ts';
import { webhookRoutes } from './webhook-routes.ts';
import { webmentionRoutes, type WebmentionRoutesDeps } from './webmention-routes.ts';

/** Room for the longest text that a file can have in the admin, however the form encodes it. */
const MAX_BODY_BYTES = 1024 * 1024;
/** For one file of the largest size. SiteWomp needs some times as much memory to read the form. */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** The part of the sign-in client the admin uses. */
export type SignIn = Pick<
  OidcClient,
  'routes' | 'requireUser' | 'requireAgentToken' | 'signedIn' | 'connectsWomps'
>;

export interface AdminDeps
  extends SiteRoutesDeps, MediaRoutesDeps, WebmentionRoutesDeps, AgentDeps {
  config: Pick<Config, 'signIn' | 'sitesUrl'>;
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
  app.all('/mcp', signIn.requireAgentToken(), (c) => answerAgent(c.req.raw, c.var.caller, deps));
  app.route('/', webhookRoutes(deps));
  app.use(signIn.requireUser);
  app.use((c, next) => {
    const { sub, name, username } = c.var.user;
    const shownName = name ?? username;
    // An agent's token does not say what the person is called, and its commits do.
    if (shownName !== undefined) deps.sites.nameOwner(personIdOf(sub), shownName);
    return next();
  });
  app.use(csrf({ origin: new URL(config.signIn.appUrl).origin }));
  const limitForm = bodyLimit({ maxSize: MAX_BODY_BYTES });
  /** Only by what the request says, because `bodyLimit` reads one that does not say it at once. */
  const limitUpload: MiddlewareHandler = async (c, next) => {
    const size = Number(c.req.header('content-length') ?? Infinity);
    if (size <= MAX_UPLOAD_BYTES) return next();
    return c.json({ problem: 'That is too much at once. Send up to 20 MB at a time.' }, 413);
  };
  app.use((c, next) =>
    c.req.method === 'POST' && /^\/sites\/[^/]+\/media$/.test(c.req.path)
      ? limitUpload(c, next)
      : limitForm(c, next),
  );
  app.route('/', siteRoutes(deps));
  app.route('/', collectionRoutes(deps));
  app.route('/', mediaRoutes(deps));
  app.route('/', webmentionRoutes(deps));
  app.route('/', settingsRoutes(deps));
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    log.error(`${c.req.method} ${c.req.path} failed`, error);
    return c.text('Internal server error.', 500);
  });
  return app;
}
