import type { OidcEnv } from '@wompland/oidc-client';
import { Hono, type Context } from 'hono';

import type { Site } from '../site.ts';
import { hostingPath } from '../ui/admin.ts';
import { siteFinder } from './own-site.ts';
import type { SiteRoutesDeps } from './site-routes.ts';
import { newWebhookSecret } from './webhook-routes.ts';

/** Gives a site a webhook, or takes it away. webhook-routes.ts answers the webhook itself. */
export function siteWebhookRoutes({ sites, webhooks }: SiteRoutesDeps): Hono<OidcEnv> {
  const withSite = siteFinder(sites);
  const routes = new Hono<OidcEnv>();

  /** Also for a new secret in place of the one that it has. */
  routes.post(
    '/webhook',
    withSite((c, site) => {
      webhooks.set(site.name, newWebhookSecret());
      return backToWebhook(c, site);
    }),
  );

  routes.post(
    '/remove-webhook',
    withSite((c, site) => {
      webhooks.remove(site.name);
      return backToWebhook(c, site);
    }),
  );

  return routes;
}

const backToWebhook = (c: Context, { name }: Site) =>
  c.redirect(`${hostingPath(name)}#webhook`, 303);
