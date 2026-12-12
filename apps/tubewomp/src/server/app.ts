import { serveStatic } from '@hono/node-server/serve-static';
import type { OidcClient } from '@wompland/oidc-client';
import { requestSpans } from '@wompland/telemetry';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { apiRoutes } from './api.ts';
import { ConflictError, NotFoundError } from './errors.ts';
import { publishedRoutes } from './published.ts';
import type { Runner } from './runner.ts';
import type { Store } from './store.ts';

export interface AppOptions {
  store: Store;
  runner: Runner;
  /** When set, the admin and /api need a signed-in, allowed user. */
  signIn?: OidcClient | undefined;
  /** The built admin, served at /. */
  adminDir?: string | undefined;
}

export function createApp(options: AppOptions): Hono {
  const app = new Hono();
  app.use(requestSpans());
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof z.ZodError) return c.json({ error: z.prettifyError(error) }, 400);
    if (error instanceof SyntaxError)
      return c.json({ error: `Invalid JSON: ${error.message}` }, 400);
    if (error instanceof NotFoundError) return c.json({ error: error.message }, 404);
    if (error instanceof ConflictError) return c.json({ error: error.message }, 409);
    console.error(error);
    return c.json({ error: 'Internal server error' }, 500);
  });
  app.get('/health', (c) => c.text('ok'));
  app.route('/p', publishedRoutes(options.store, options.runner));
  // Registered after /health and /p, which answer first, so they stay public.
  if (options.signIn !== undefined) {
    app.route('/', options.signIn.routes);
    app.use('*', options.signIn.requireUser);
  }
  app.route('/api', apiRoutes(options.store, options.runner));
  if (options.adminDir !== undefined) app.use('*', serveStatic({ root: options.adminDir }));
  return app;
}
