import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import type { Config } from '../config.ts';
import type { Sites } from '../db/sites.ts';
import { settingsPath } from '../ui/admin.ts';
import { contentFinder } from './own-content.ts';
import { settingsCollectionRoutes } from './settings-collection-routes.ts';
import { settingsContentRoutes } from './settings-content-routes.ts';
import { settingsSiteRoutes } from './settings-site-routes.ts';
import type { SiteContentDeps } from './site-content.ts';

export interface SettingsRoutesDeps extends SiteContentDeps {
  sites: Sites;
  config: Pick<Config, 'signIn'>;
}

/** Where a person changes the settings of a site, and what the admin edits. */
export function settingsRoutes(deps: SettingsRoutesDeps): Hono<OidcEnv> {
  const withContent = contentFinder(deps);
  const routes = new Hono<OidcEnv>().basePath('/sites/:name/settings');
  routes.get(
    '/',
    withContent((c, { site, config }) =>
      c.redirect(
        `${settingsPath(site.name)}/${config?.settings === undefined ? 'content' : 'site'}`,
      ),
    ),
  );
  routes.route('/site', settingsSiteRoutes(deps));
  routes.route('/content', settingsContentRoutes(deps));
  routes.route('/content', settingsCollectionRoutes(deps));
  return routes;
}
