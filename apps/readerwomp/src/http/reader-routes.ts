import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppDeps } from './app.ts';
import { readerIconRoutes } from './reader-icon-routes.ts';
import { readerMarkRoutes } from './reader-mark-routes.ts';
import { readerPostRoutes } from './reader-post-routes.ts';
import { readerUpdateRoutes } from './reader-update-routes.ts';

/** The posts of someone who has set ReaderWomp up, and everything they do with them. */
export function readerRoutes(deps: AppDeps): Hono<OidcEnv> {
  const routes = new Hono<OidcEnv>();
  routes.route('/', readerPostRoutes(deps));
  routes.route('/', readerUpdateRoutes(deps));
  routes.route('/', readerMarkRoutes(deps));
  routes.route('/', readerIconRoutes(deps));
  routes.onError((error, c) => {
    if (error instanceof z.ZodError) return c.text('ReaderWomp does not understand this.', 400);
    throw error;
  });
  return routes;
}
