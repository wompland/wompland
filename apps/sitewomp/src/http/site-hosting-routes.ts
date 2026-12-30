import type { OidcEnv } from '@wompland/oidc-client';
import { log } from '@wompland/telemetry';
import { Hono } from 'hono';

import { statusOf } from '../ui/admin.ts';
import { formText } from './form-text.ts';
import { hostingPageMaker } from './hosting-page.ts';
import { backToHosting, pageSender, siteFinder } from './own-site.ts';
import type { SiteRoutesDeps } from './site-routes.ts';

/** Shows how a site is hosted, puts it live again, and removes it. */
export function siteHostingRoutes(deps: SiteRoutesDeps): Hono<OidcEnv> {
  const { sites, registry, releases, publisher, config } = deps;
  const page = pageSender(config.signIn.issuer);
  const pageOf = hostingPageMaker(deps);
  const withSite = siteFinder(sites);
  const routes = new Hono<OidcEnv>();

  routes.get(
    '/hosting',
    withSite(async (c, site) => page(c, await pageOf(site))),
  );

  /** For the script that says when the last save is live. */
  routes.get(
    '/status',
    withSite((c, site) => c.json(statusOf({ site, isBusy: publisher.isBusy(site) }))),
  );

  routes.post(
    '/build',
    withSite((c, site) => {
      publisher.buildAgain(site, site.ownerName ?? 'SiteWomp');
      return backToHosting(c, site);
    }),
  );

  routes.post(
    '/update',
    withSite((c, site) => {
      void publisher
        .update(site.name)
        .catch((error: unknown) => log.error(`${site.name} could not be updated`, error));
      return backToHosting(c, site);
    }),
  );

  routes.post(
    '/start',
    withSite((c, site) => {
      if (site.savedAt === 0) {
        void publisher
          .startFromStarter(site.name)
          .catch((error: unknown) => log.error(`${site.name} could not be started`, error));
      }
      return backToHosting(c, site);
    }),
  );

  routes.post(
    '/rollback',
    withSite(async (c, site) => {
      const release = await releases.find(site.name, await formText(c, 'release'));
      if (release === undefined) return c.notFound();
      await publisher.rollBack(site.name, release);
      return backToHosting(c, site);
    }),
  );

  routes.post(
    '/remove',
    withSite(async (c, site) => {
      if (site.liveRelease !== undefined || publisher.isBusy(site)) return backToHosting(c, site);
      await registry.remove(site.name);
      return c.redirect('/', 303);
    }),
  );

  return routes;
}
