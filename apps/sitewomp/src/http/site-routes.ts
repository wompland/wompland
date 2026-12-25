import type { OidcEnv } from '@wompland/oidc-client';
import { log } from '@wompland/telemetry';
import { Hono, type Context } from 'hono';

import type { Config } from '../config.ts';
import type { Domains } from '../db/domains.ts';
import type { Sites } from '../db/sites.ts';
import type { SiteRegistry } from '../site-registry.ts';
import { isWithin, parseDomain } from '../domain.ts';
import type { DeployKeys } from '../deploy-keys.ts';
import type { LiveSites } from '../live-sites.ts';
import type { Publisher } from '../publisher.ts';
import type { Releases } from '../releases.ts';
import { parseRepository, parseSiteName, personIdOf, remoteOf, type Site } from '../site.ts';
import type { Collections } from '../collections.ts';
import { newSitePage, type NewSiteErrors } from '../ui/new-site.ts';
import type { NewDomain } from '../ui/addresses.ts';
import { sitePage } from '../ui/site.ts';
import { sitesPage } from '../ui/sites.ts';
import { formText } from './form-text.ts';
import { pageSender, siteFinder } from './own-site.ts';

export interface SiteRoutesDeps {
  sites: Sites;
  registry: SiteRegistry;
  keys: DeployKeys;
  releases: Releases;
  live: LiveSites;
  publisher: Publisher;
  domains: Domains;
  collections: Collections;
  config: Pick<Config, 'signIn' | 'sitesUrl'>;
}

/** What a signed-in person does with their sites. */
export function siteRoutes(deps: SiteRoutesDeps): Hono<OidcEnv> {
  const { sites, domains, registry, keys, releases, live, publisher, collections, config } = deps;
  const { appUrl, issuer } = config.signIn;
  const ourHosts = [config.sitesUrl, appUrl, issuer].map((url) => new URL(url).hostname);

  const page = pageSender(issuer);
  const pageOf = async (site: Site, newDomain?: NewDomain) => {
    const isBusy = publisher.isBusy(site);
    return sitePage({
      site,
      address: live.addressOf(site.name),
      ownAddress: live.ownAddressOf(site.name),
      domains: domains.of(site.name),
      newDomain,
      isBusy,
      // The files are not at hand during a build.
      collections: isBusy ? [] : Object.keys(await collections.of(site)),
      publicKey: await keys.publicKey(site.name),
      releases: await releases.list(site.name),
    });
  };

  const withSite = siteFinder(sites);
  const backToSite = (c: Context, { name }: Site) => c.redirect(`/sites/${name}`, 303);

  const routes = new Hono<OidcEnv>();

  routes.get('/', (c) => {
    const mine = sites.of(personIdOf(c.var.user.sub));
    const shown = mine.map((site) => ({
      site,
      address: live.addressOf(site.name),
      isBusy: publisher.isBusy(site),
    }));
    return page(c, sitesPage(shown));
  });

  routes.get('/new', (c) => page(c, newSitePage({ name: '', repository: '', errors: {} })));

  routes.post('/new', async (c) => {
    const typed = { name: await formText(c, 'name'), repository: await formText(c, 'repository') };
    const name = parseSiteName(typed.name.trim());
    const repository = parseRepository(typed.repository);
    if (name === undefined || repository === undefined) {
      const errors: NewSiteErrors = {
        ...(name === undefined && {
          name: 'Use up to 40 lowercase letters, digits and single hyphens.',
        }),
        ...(repository === undefined && {
          repository: 'Use the address of a repository on GitHub.',
        }),
      };
      return page(c, newSitePage({ ...typed, errors }), 400);
    }
    const owner = personIdOf(c.var.user.sub);
    if (!(await registry.add({ name, owner, remote: remoteOf(repository) }))) {
      const errors = { name: 'Another site has this name.' };
      return page(c, newSitePage({ ...typed, errors }), 409);
    }
    return c.redirect(`/sites/${name}`, 303);
  });

  routes.get(
    '/sites/:name',
    withSite(async (c, site) => page(c, await pageOf(site))),
  );

  routes.post(
    '/sites/:name/domains',
    withSite(async (c, site) => {
      const typed = await formText(c, 'domain');
      const refuse = async (error: string, status: 400 | 409) =>
        page(c, await pageOf(site, { typed, error }), status);
      const domain = parseDomain(typed);
      if (domain === undefined || ourHosts.some((host) => isWithin(domain, host))) {
        return refuse('Use a domain of your own, such as www.example.com.', 400);
      }
      if (!domains.add(site.name, domain)) return refuse('A site here has this domain.', 409);
      return backToSite(c, site);
    }),
  );

  routes.post(
    '/sites/:name/main-domain',
    withSite(async (c, site) => {
      domains.setMain(site.name, await formText(c, 'domain'));
      return backToSite(c, site);
    }),
  );

  routes.post(
    '/sites/:name/remove-domain',
    withSite(async (c, site) => {
      domains.remove(site.name, await formText(c, 'domain'));
      return backToSite(c, site);
    }),
  );

  routes.post(
    '/sites/:name/build',
    withSite((c, site) => {
      // Before the first update there is nothing to build.
      if (site.savedAt > 0) publisher.publish(site.name, site.ownerName ?? 'SiteWomp');
      return backToSite(c, site);
    }),
  );

  routes.post(
    '/sites/:name/update',
    withSite((c, site) => {
      void publisher
        .update(site.name)
        .catch((error: unknown) => log.error(`${site.name} could not be updated`, error));
      return backToSite(c, site);
    }),
  );

  routes.post(
    '/sites/:name/start',
    withSite((c, site) => {
      if (site.savedAt === 0) {
        void publisher
          .startFromStarter(site.name, site.ownerName ?? 'SiteWomp')
          .catch((error: unknown) => log.error(`${site.name} could not be started`, error));
      }
      return backToSite(c, site);
    }),
  );

  routes.post(
    '/sites/:name/rollback',
    withSite(async (c, site) => {
      const wanted = await formText(c, 'release');
      const release = (await releases.list(site.name)).find((id) => id === wanted);
      if (release === undefined) return c.notFound();
      await publisher.rollBack(site.name, release);
      return backToSite(c, site);
    }),
  );

  routes.post(
    '/sites/:name/remove',
    withSite(async (c, site) => {
      if (site.liveRelease !== undefined || publisher.isBusy(site)) return backToSite(c, site);
      await registry.remove(site.name);
      return c.redirect('/', 303);
    }),
  );

  return routes;
}
