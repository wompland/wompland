import { fileURLToPath } from 'node:url';
import type { Destination, OidcClient, OidcEnv } from '@wompland/oidc-client';
import { log, requestSpans } from '@wompland/telemetry';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { etag, RETAINED_304_HEADERS } from 'hono/etag';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { upgradeWebSocket } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { WebSocketServer } from 'ws';

import type { Config } from '../config.ts';
import type { River, Store } from '../db/store.ts';
import { LOCAL_OWNER } from '../owner.ts';
import type { Push } from '../push/index.ts';
import type { FeedRecord } from '../types.ts';
import { apiRoutes } from './api.ts';
import { homepage } from './home.ts';
import { iconRoutes } from './icons.ts';
import { listChangeRoutes } from './list-changes.ts';
import { listUseRoutes } from './list-uses.ts';
import { manageRoutes, type ManageEnv } from './manage.ts';
import { problemRoutes } from './problems.ts';
import { publicRoutes } from './public.ts';
import { riversApiRoutes } from './rivers-api.ts';
import { createSocketHub, MAX_FRAME_BYTES } from './socket.ts';
import { privateAnswers, signedInOwner } from './viewer.ts';

/** The part of the sign-in client the app uses. */
export type SignIn = Pick<
  OidcClient,
  | 'routes'
  | 'requireUser'
  | 'requirePersonToken'
  | 'requireAppToken'
  | 'silentSignIn'
  | 'signedIn'
  | 'signInGrant'
> & { destination: (address: string) => Pick<Destination, 'forPerson'> };

export interface AppDeps {
  store: Store;
  config: Config;
  push: Push;
  /** Call after any change to the rivers: the poller then follows the lists they name. */
  syncLists: () => void;
  /** Reads a list now, and ends when it has. For a list that a river just began to need. */
  readList: (address: string) => Promise<void>;
  /** Reads a river's list and its new feeds now, and ends when it has. */
  readNewFeed: (river: River, feedUrl: string) => Promise<void>;
  /** Has a list read again soon, because its womp says that it changed. */
  listChanged: (address: string) => void;
  /** When set, managing rivers needs a signed-in, allowed person. Without it, anyone may. */
  signIn?: SignIn;
  /** The built style sheet, script and brand files, served at /. */
  assetsDir?: string;
  /** How many `/_ws/` clients may be open at once. Defaults to `MAX_SOCKETS`. */
  maxSockets?: number;
}

/**
 * A body-hash ETag, so a client that sends it back with If-None-Match gets an empty 304
 * when nothing changed. Each response's own Cache-Control still decides how long it may
 * be reused without asking. The 304 keeps the CORS header, so a cross-origin caller
 * revalidating by hand can read it.
 */
const revalidation = etag({
  retainedHeaders: [...RETAINED_304_HEADERS, 'access-control-allow-origin'],
});

/** `public/` sits two levels up from both `src/http/` and `dist/http/`. */
const PUBLIC_DIR = fileURLToPath(new URL('../../public', import.meta.url));

/**
 * The client modules have no version in their URLs, so a browser keeps each one
 * only briefly: five minutes bounds how long a page can mix a cached module with a
 * newer one after a deploy.
 */
const clientHeaders = createMiddleware(async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Cache-Control', 'public, max-age=300');
});

/**
 * `public/` under `/static/`. Other sites embed the client elements, and a browser
 * loads a module from another origin only when the response allows it.
 */
function mountStatic(app: Hono<AppEnv>): void {
  app.use('/static/client/*', cors(), clientHeaders);
  app.use(
    '/static/*',
    serveStatic({
      root: PUBLIC_DIR,
      rewriteRequestPath: (p) => p.slice('/static'.length),
    }),
  );
}

type AppEnv = OidcEnv & ManageEnv;

export function createApp(deps: AppDeps): {
  app: Hono<AppEnv>;
  /** For `serve`, which hands it the upgrades that `/_ws/` admits. */
  websocket: { server: WebSocketServer };
  /** Sends `updatedFeed` to every open `/_ws/` client. */
  broadcast: (feed: FeedRecord) => void;
} {
  const app = new Hono<AppEnv>();
  // The default `maxPayload` lets one frame buffer 100 MiB.
  const server = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
  const hub = createSocketHub(deps.maxSockets);

  app.use(requestSpans());
  app.get('/healthz', (c) => c.text('ok'));
  app.get('/_ws/', hub.admit, upgradeWebSocket(hub.events));
  // Push verification must always echo its challenge, so those routes come before ETags.
  app.route('/', deps.push.routes);
  app.use('*', privateAnswers);
  app.use('*', revalidation);
  mountStatic(app);
  const { signIn } = deps;
  // Before the calls that any page may make, since these are only for womps with a token.
  if (signIn !== undefined) {
    app.route('/api/rivers', riversApiRoutes(deps, signIn));
    app.route('/api/list-changes', listChangeRoutes(deps, signIn));
    app.route('/', listUseRoutes(deps, signIn));
  }
  app.route('/', apiRoutes(deps));
  app.route('/', problemRoutes(deps));
  app.route('/', iconRoutes(deps));
  app.route('/', publicRoutes(deps));
  if (deps.assetsDir !== undefined) app.use('*', serveStatic({ root: deps.assetsDir }));
  // Everything above answers first, so it stays public.
  if (signIn !== undefined) {
    app.route('/', signIn.routes);
    app.get('/', homepage(signIn, deps.config.userAgent));
    app.use('*', signIn.requireUser);
  }
  app.use('*', async (c, next) => {
    c.set('owner', signIn === undefined ? LOCAL_OWNER : signedInOwner(deps.store, c.var.user));
    await next();
  });
  app.route('/', manageRoutes(deps));
  app.onError((err, c) => {
    // A deliberate refusal, such as the 413 from a body limit, carries its own response.
    if (err instanceof HTTPException) return err.getResponse();
    log.error(`${c.req.method} ${c.req.path} failed`, err);
    return c.json({ message: 'Internal server error.' }, 500);
  });
  return { app, websocket: { server }, broadcast: hub.broadcast };
}
