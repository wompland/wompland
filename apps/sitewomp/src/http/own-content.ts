import { BuildIsRunning } from '../content/content-files.ts';
import type { Site } from '../site.ts';
import { publishingPage, unreadablePage } from '../ui/collection.ts';
import { pageSender, siteFinder, type PersonContext } from './own-site.ts';
import type { SettingsRoutesDeps } from './settings-routes.ts';
import { problemIn, siteContentReader, type SiteContent } from './site-content.ts';

export type OwnContent = SiteContent & { site: Site };
type ContentHandler = (c: PersonContext, asked: OwnContent) => Response | Promise<Response>;

/** Gives a handler the site that the address names, with what its files say. */
export function contentFinder(deps: SettingsRoutesDeps) {
  const page = pageSender(deps.config.signIn.issuer);
  const withSite = siteFinder(deps.sites);
  const contentOf = siteContentReader(deps);
  return (handle: ContentHandler) =>
    withSite(async (c, site) => {
      try {
        return await handle(c, { ...(await contentOf(site)), site });
      } catch (error) {
        if (error instanceof BuildIsRunning) return page(c, publishingPage(site), 409);
        return page(c, unreadablePage(site, problemIn(error)), 409);
      }
    });
}
