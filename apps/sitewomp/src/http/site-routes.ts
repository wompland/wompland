import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import type { Config } from '../config.ts';
import type { Domains } from '../db/domains.ts';
import type { Sites } from '../db/sites.ts';
import type { Webhooks } from '../db/webhooks.ts';
import type { DeployKeys } from '../deploy-keys.ts';
import type { Releases } from '../releases.ts';
import type { SiteRegistry } from '../site-registry.ts';
import type { SiteContentDeps } from './site-content.ts';
import { siteDeskRoutes } from './site-desk-routes.ts';
import { siteDomainRoutes } from './site-domain-routes.ts';
import { siteHostingRoutes } from './site-hosting-routes.ts';
import { siteListRoutes } from './site-list-routes.ts';
import { siteWebhookRoutes } from './site-webhook-routes.ts';

export interface SiteRoutesDeps extends SiteContentDeps {
  sites: Sites;
  registry: SiteRegistry;
  keys: DeployKeys;
  releases: Releases;
  domains: Domains;
  webhooks: Webhooks;
  config: Pick<Config, 'signIn' | 'sitesUrl'>;
}

/** What a signed-in person does with their sites. */
export function siteRoutes(deps: SiteRoutesDeps): Hono<OidcEnv> {
  const routes = new Hono<OidcEnv>();
  routes.route('/', siteListRoutes(deps));
  routes.route('/sites/:name', siteDeskRoutes(deps));
  routes.route('/sites/:name', siteHostingRoutes(deps));
  routes.route('/sites/:name', siteDomainRoutes(deps));
  routes.route('/sites/:name', siteWebhookRoutes(deps));
  return routes;
}
