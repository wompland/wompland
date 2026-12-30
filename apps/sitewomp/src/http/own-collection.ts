import { BuildIsRunning } from '../content/content-files.ts';
import type { Collection } from '../site-config.ts';
import { SiteProblem } from '../site-problem.ts';
import type { Site, SiteName } from '../site.ts';
import { TurnsByName } from '../turns.ts';
import { publishingPage, unreadablePage } from '../ui/collection.ts';
import { notSavedPage } from '../ui/entry.ts';
import type { CollectionRoutesDeps } from './collection-routes.ts';
import { pageSender, siteFinder, type PersonContext } from './own-site.ts';
import { siteContentReader, type SiteContent } from './site-content.ts';

/** For how long a save waits for a build. Most of them take seconds. */
const SAVE_WAITS_MS = 60_000;

/** What a request about a collection is about. */
export interface Asked extends SiteContent {
  site: Site;
  /** The name of the collection in the config. */
  name: string;
  collection: Collection;
}
type CollectionHandler = (c: PersonContext, asked: Asked) => Response | Promise<Response>;

/**
 * Gives a handler the collection that the address names, and lets those that change a site take
 * turns. All routes of collections need the same finder, or they would not wait for each other.
 */
export function collectionFinder(deps: CollectionRoutesDeps) {
  const { sites, publisher, config } = deps;
  const page = pageSender(config.signIn.issuer);
  const withSite = siteFinder(sites);
  const contentOf = siteContentReader(deps);
  /** Two entries that are saved at once would otherwise both get an address that was free before. */
  const changes = new TurnsByName<SiteName>();

  type Work = () => Promise<Response>;
  const withCollection = (
    handle: CollectionHandler,
    inTurn = (_site: SiteName, work: Work) => work(),
  ) =>
    withSite(async (c, site) => {
      const answer = async (site: Site) => {
        const content = await contentOf(site);
        const name = c.req.param('collection') ?? '';
        const all = content.shown.collections;
        const collection = Object.hasOwn(all, name) ? all[name] : undefined;
        if (collection !== undefined)
          return await handle(c, { ...content, site, name, collection });
        const texts = await textsFrom(c);
        return texts.length === 0 ? c.notFound() : page(c, notSavedPage(site, texts), 409);
      };
      const answerForm = () =>
        answer(sites.get(site.name) ?? site).catch(async (error: unknown) => {
          if (!(error instanceof BuildIsRunning)) throw error;
          return answer((await publisher.settled(site.name, SAVE_WAITS_MS)) ?? site);
        });
      try {
        if (c.req.method !== 'POST') return await answer(site);
        // First all of the form, because nobody should wait for the slow connection of someone else.
        await c.req.formData();
        return await inTurn(site.name, answerForm);
      } catch (error) {
        const isRunning = error instanceof BuildIsRunning;
        if (!isRunning && !(error instanceof SiteProblem)) throw error;
        // What was typed stays.
        const texts = await textsFrom(c);
        if (texts.length > 0) return page(c, notSavedPage(site, texts), 409);
        // After a restart, nobody has seen the files yet that the build has.
        if (isRunning) return page(c, publishingPage(site));
        return page(c, unreadablePage(site, error.message), 409);
      }
    });

  /** For what changes the site. */
  const withTurn = (handle: CollectionHandler) =>
    withCollection(handle, (site, work) => changes.take(site, work));

  return { withCollection, withTurn };
}

/** Everything that the person wrote, whatever the fields are. */
async function textsFrom(c: PersonContext): Promise<string[]> {
  if (c.req.method !== 'POST') return [];
  const form = await c.req.formData();
  return [...form].flatMap(([name, value]) => {
    const isTyped = name === 'body' || /^(field|cite|photo)-/.test(name);
    return isTyped && typeof value === 'string' && value.trim() !== '' ? value : [];
  });
}
