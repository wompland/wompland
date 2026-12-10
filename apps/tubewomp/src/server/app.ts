import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { basicAuth } from 'hono/basic-auth';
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
  /** When set, the admin and /api need HTTP Basic auth as `admin` with this password. */
  adminPassword?: string | undefined;
  /** The built admin, served at /. */
  adminDir?: string | undefined;
}

export function createApp(options: AppOptions): Hono {
  const app = new Hono();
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
  app.route('/p', publishedRoutes(options.store, options.runner));
  // Registered after /p, which answers first, so published URLs stay public.
  if (options.adminPassword !== undefined) {
    app.use(
      '*',
      basicAuth({ username: 'admin', password: options.adminPassword, realm: 'TubeWomp' }),
    );
  }
  app.route('/api', apiRoutes(options.store, options.runner));
  if (options.adminDir !== undefined) app.use('*', serveStatic({ root: options.adminDir }));
  return app;
}
