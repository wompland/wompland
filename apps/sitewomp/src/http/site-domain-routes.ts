import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import { isWithin, parseDomain } from '../domain.ts';
import { formText } from './form-text.ts';
import { hostingPageMaker } from './hosting-page.ts';
import { backToHosting, pageSender, siteFinder } from './own-site.ts';
import type { SiteRoutesDeps } from './site-routes.ts';

/** Changes the domains of a site. */
export function siteDomainRoutes(deps: SiteRoutesDeps): Hono<OidcEnv> {
  const { sites, domains, config } = deps;
  const { appUrl, issuer } = config.signIn;
  const ourHosts = [config.sitesUrl, appUrl, issuer].map((url) => new URL(url).hostname);
  const page = pageSender(issuer);
  const pageOf = hostingPageMaker(deps);
  const withSite = siteFinder(sites);
  const routes = new Hono<OidcEnv>();

  routes.post(
    '/domains',
    withSite(async (c, site) => {
      const typed = await formText(c, 'domain');
      const refuse = async (error: string, status: 400 | 409) =>
        page(c, await pageOf(site, { typed, error }), status);
      const domain = parseDomain(typed);
      if (domain === undefined || ourHosts.some((host) => isWithin(domain, host))) {
        return refuse('Use a domain of your own, such as www.example.com.', 400);
      }
      if (!domains.add(site.name, domain)) return refuse('A site here has this domain.', 409);
      return backToHosting(c, site);
    }),
  );

  routes.post(
    '/main-domain',
    withSite(async (c, site) => {
      domains.setMain(site.name, await formText(c, 'domain'));
      return backToHosting(c, site);
    }),
  );

  routes.post(
    '/remove-domain',
    withSite(async (c, site) => {
      domains.remove(site.name, await formText(c, 'domain'));
      return backToHosting(c, site);
    }),
  );

  return routes;
}
