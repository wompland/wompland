import type { OidcEnv } from '@wompland/oidc-client';
import { log } from '@wompland/telemetry';
import { Hono, type Context } from 'hono';

import type { Config } from '../config.ts';
import type { Domains } from '../db/domains.ts';
import type { Sites } from '../db/sites.ts';
import type { Webhooks } from '../db/webhooks.ts';
import type { SiteRegistry } from '../site-registry.ts';
import { isWithin, parseDomain } from '../domain.ts';
import type { DeployKeys } from '../deploy-keys.ts';
import type { Releases } from '../releases.ts';
import { parseRepository, parseSiteName, personIdOf, remoteOf, type Site } from '../site.ts';
import { newSitePage, type NewSiteErrors } from '../ui/new-site.ts';
import type { NewDomain } from '../ui/addresses.ts';
import { hostingPath, statusOf } from '../ui/admin.ts';
import { publishingPage, unreadablePage } from '../ui/collection.ts';
import { deskPage } from '../ui/desk.ts';
import { byTime, summaryOf } from '../ui/entry-summary.ts';
import { sitePage } from '../ui/site.ts';
import { sitesPage } from '../ui/sites.ts';
import { formText } from './form-text.ts';
import { pageSender, siteFinder } from './own-site.ts';
import { newWebhookSecret, webhookAddress } from './webhook-routes.ts';
import {
  problemIn,
  siteContentReader,
  type SiteContent,
  type SiteContentDeps,
} from './site-content.ts';
import { BuildIsRunning } from '../content/content-files.ts';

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
  const { sites, domains, webhooks, registry, keys, releases, live } = deps;
  const { publisher, collections, config } = deps;
  const { appUrl, issuer } = config.signIn;
  const ourHosts = [config.sitesUrl, appUrl, issuer].map((url) => new URL(url).hostname);

  const page = pageSender(issuer);
  const contentOf = siteContentReader(deps);
  /** The page of a site works without its files too. */
  const contentIfSeen = async (site: Site): Promise<SiteContent | undefined> => {
    if (site.savedAt === 0) return undefined;
    try {
      return await contentOf(site);
    } catch (error) {
      if (error instanceof BuildIsRunning) return undefined;
      throw error;
    }
  };
  const pageOf = async (site: Site, newDomain?: NewDomain) => {
    const isBusy = publisher.isBusy(site);
    const content = await contentIfSeen(site);
    const webhook = webhooks.of(site.name);
    return sitePage({
      site,
      shown: content?.shown ?? {
        site,
        address: live.addressOf(site.name),
        isBusy,
        collections: {},
        media: undefined,
        webmentions: undefined,
      },
      address: live.addressOf(site.name),
      ownAddress: live.ownAddressOf(site.name),
      domains: domains.of(site.name),
      newDomain,
      webhook: webhook && { ...webhook, address: webhookAddress(site.name, appUrl) },
      isBusy,
      publicKey: await keys.publicKey(site.name),
      releases: await releases.list(site.name),
    });
  };

  const withSite = siteFinder(sites);
  const withDesk: typeof withSite = (handle) =>
    withSite(async (c, site) => {
      try {
        return await handle(c, site);
      } catch (error) {
        if (error instanceof BuildIsRunning) return page(c, publishingPage(site));
        return page(c, unreadablePage(site, problemIn(error)), 409);
      }
    });
  const backToSite = (c: Context, { name }: Site) => c.redirect(hostingPath(name), 303);
  const backToWebhook = (c: Context, { name }: Site) =>
    c.redirect(`${hostingPath(name)}#webhook`, 303);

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
    withDesk(async (c, site) => {
      const content = await contentIfSeen(site);
      const named = Object.entries(content?.shown.collections ?? {});
      if (content === undefined || named.length === 0) return page(c, await pageOf(site));
      const now = Temporal.Now.instant();
      const all = await Promise.all(
        named.map(async ([name, collection]) => {
          const summaries = await collections.list(site, collection, (entry) =>
            summaryOf(collection, entry, now),
          );
          return { name, collection, entries: summaries.toSorted(byTime) };
        }),
      );
      return page(c, deskPage(content.shown, all, content.timeZone));
    }),
  );

  routes.get(
    '/sites/:name/hosting',
    withSite(async (c, site) => page(c, await pageOf(site))),
  );

  /** For the script that says when the last save is live. */
  routes.get(
    '/sites/:name/status',
    withSite((c, site) => c.json(statusOf({ site, isBusy: publisher.isBusy(site) }))),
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

  /** Also for a new secret in place of the one that it has. */
  routes.post(
    '/sites/:name/webhook',
    withSite((c, site) => {
      webhooks.set(site.name, newWebhookSecret());
      return backToWebhook(c, site);
    }),
  );

  routes.post(
    '/sites/:name/remove-webhook',
    withSite((c, site) => {
      webhooks.remove(site.name);
      return backToWebhook(c, site);
    }),
  );

  routes.post(
    '/sites/:name/build',
    withSite((c, site) => {
      publisher.buildAgain(site, site.ownerName ?? 'SiteWomp');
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
          .startFromStarter(site.name)
          .catch((error: unknown) => log.error(`${site.name} could not be started`, error));
      }
      return backToSite(c, site);
    }),
  );

  routes.post(
    '/sites/:name/rollback',
    withSite(async (c, site) => {
      const release = await releases.find(site.name, await formText(c, 'release'));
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
