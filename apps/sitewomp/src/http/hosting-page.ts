import type { Site } from '../site.ts';
import type { NewDomain } from '../ui/addresses.ts';
import type { Html } from '../ui/layout.ts';
import { sitePage } from '../ui/site.ts';
import { seenContentReader } from './site-content.ts';
import type { SiteRoutesDeps } from './site-routes.ts';
import { webhookAddress } from './webhook-routes.ts';

/** Gathers what the page about the hosting of a site shows. The page works without its files too. */
export function hostingPageMaker(deps: SiteRoutesDeps) {
  const { domains, webhooks, keys, releases, live, publisher, config } = deps;
  const { appUrl } = config.signIn;
  const contentIfSeen = seenContentReader(deps);
  return async (site: Site, newDomain?: NewDomain): Promise<Html> => {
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
}
