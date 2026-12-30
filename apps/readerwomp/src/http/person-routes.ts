import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import type { AppDeps } from './app.ts';
import { settingsRoutes } from './settings-routes.ts';
import { setupRoutes } from './setup-routes.ts';

/** What a signed-in person sees besides their posts: setup, where they land after it, and settings. */
export function personRoutes(deps: AppDeps): Hono<OidcEnv> {
  const routes = new Hono<OidcEnv>();
  /** The reader answers this for everyone who has set ReaderWomp up. */
  routes.get('/', (c) => c.redirect('/setup'));
  routes.route('/setup', setupRoutes(deps));
  routes.route('/settings', settingsRoutes(deps));
  return routes;
}
