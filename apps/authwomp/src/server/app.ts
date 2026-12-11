import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import type { SigningKey } from './keys.ts';
import { oidcRoutes } from './oidc.ts';
import type { Store } from './store.ts';

export interface AppDeps {
  /** Public base URL with no trailing slash. */
  issuer: string;
  store: Store;
  signingKey: SigningKey;
  /** The built client assets and brand files, served at /. */
  assetsDir?: string | undefined;
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  app.route('/', oidcRoutes(deps));
  if (deps.assetsDir !== undefined) app.use('*', serveStatic({ root: deps.assetsDir }));
  return app;
}
