import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import { BuildIsRunning } from '../content/content-files.ts';
import { publishingPage, unreadablePage } from '../ui/collection.ts';
import { deskPage } from '../ui/desk.ts';
import { byTime, summaryOf } from '../ui/entry-summary.ts';
import { hostingPageMaker } from './hosting-page.ts';
import { pageSender, siteFinder } from './own-site.ts';
import { problemIn, seenContentReader } from './site-content.ts';
import type { SiteRoutesDeps } from './site-routes.ts';

/** Where a person starts to write for a site. One without collections shows its hosting. */
export function siteDeskRoutes(deps: SiteRoutesDeps): Hono<OidcEnv> {
  const { sites, collections, config } = deps;
  const page = pageSender(config.signIn.issuer);
  const pageOf = hostingPageMaker(deps);
  const contentIfSeen = seenContentReader(deps);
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
  const routes = new Hono<OidcEnv>();

  routes.get(
    '/',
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

  return routes;
}
