import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import type { Collections, Entry } from '../collections.ts';
import type { Config } from '../config.ts';
import type { Sites } from '../db/sites.ts';
import { oneLine, type EntryContent } from '../entry-text.ts';
import type { LiveSites } from '../live-sites.ts';
import type { Publisher } from '../publisher.ts';
import type { Collection } from '../site-config.ts';
import { SiteProblem } from '../site-problem.ts';
import type { Site } from '../site.ts';
import {
  collectionPage,
  collectionPath,
  entryPath,
  publishingPage,
  type ShownCollection,
} from '../ui/collection.ts';
import { entryPage, newEntryPage, notSavedPage } from '../ui/entry.ts';
import { formText } from './form-text.ts';
import { pageSender, siteFinder, type PersonContext } from './own-site.ts';

export interface CollectionRoutesDeps {
  sites: Sites;
  live: LiveSites;
  publisher: Publisher;
  collections: Collections;
  config: Pick<Config, 'signIn'>;
}

interface Asked {
  site: Site;
  collection: Collection;
  shown: ShownCollection;
}
type CollectionHandler = (c: PersonContext, asked: Asked) => Response | Promise<Response>;

/** Where a person edits the content of their sites. */
export function collectionRoutes(deps: CollectionRoutesDeps): Hono<OidcEnv> {
  const { sites, live, publisher, collections, config } = deps;
  const page = pageSender(config.signIn.issuer);
  const withSite = siteFinder(sites);

  const withCollection = (handle: CollectionHandler) =>
    withSite(async (c, site) => {
      const name = c.req.param('collection') ?? '';
      const all = await collections.of(site);
      const collection = Object.hasOwn(all, name) ? all[name] : undefined;
      if (collection === undefined) {
        const texts = await textsFrom(c);
        return texts.length === 0 ? c.notFound() : page(c, notSavedPage(site, texts), 409);
      }
      return handle(c, {
        site,
        collection,
        shown: { site, name, address: live.addressOf(site.name) },
      });
    });

  /** The files are not at hand during a build, so a page that shows them says so until it is over. */
  const whenBuilt = (handle: CollectionHandler) => {
    const answer = withCollection(handle);
    return withSite((c, site) =>
      publisher.isBusy(site) ? page(c, publishingPage(site)) : answer(c),
    );
  };

  const routes = new Hono<OidcEnv>().basePath('/sites/:name/collections/:collection');

  routes.get(
    '/',
    whenBuilt(async (c, { site, collection, shown }) => {
      try {
        return page(c, collectionPage(shown, await collections.list(site, collection)));
      } catch (error) {
        return page(c, collectionPage(shown, [], problemIn(error)), 409);
      }
    }),
  );

  routes.get(
    '/new',
    whenBuilt((c, { collection, shown }) => {
      const fields = Object.fromEntries(Object.keys(collection.fields).map((name) => [name, '']));
      return page(c, newEntryPage(shown, { fields, body: '' }));
    }),
  );

  routes.post(
    '/new',
    withCollection(async (c, { site, collection, shown }) => {
      const typed = await contentFrom(c, collection);
      try {
        const entry = await collections.add(site, collection, typed, authorOf(site));
        return c.redirect(entryPath(shown, entry), 303);
      } catch (error) {
        return page(c, newEntryPage(shown, typed, problemIn(error)), 409);
      }
    }),
  );

  routes.get(
    '/entries/:entry',
    whenBuilt(async (c, { site, collection, shown }) => {
      const name = c.req.param('entry') ?? '';
      try {
        const entry = await collections.open(site, collection, name);
        return entry === undefined ? c.notFound() : page(c, entryPage(shown, name, entry));
      } catch (error) {
        const problem = `${name}.md cannot be opened. ${problemIn(error)}`;
        const entries = await collections.list(site, collection).catch(() => []);
        return page(c, collectionPage(shown, entries, problem), 409);
      }
    }),
  );

  routes.post(
    '/entries/:entry',
    withCollection(async (c, { site, collection, shown }) => {
      const name = c.req.param('entry') ?? '';
      const typed: Entry = {
        ...(await contentFrom(c, collection)),
        version: await formText(c, 'version'),
      };
      try {
        await collections.change({ site, collection, name }, typed, authorOf(site));
        return c.redirect(entryPath(shown, name), 303);
      } catch (error) {
        const problem = problemIn(error);
        // Nobody should lose what they wrote. Whoever saves again has seen what they replace.
        const current = await collections.open(site, collection, name).catch(() => undefined);
        const isOld = current !== undefined && current.version !== typed.version;
        const shownEntry = { ...typed, version: current?.version ?? typed.version };
        const why = isOld ? { problem, replaces: current } : { problem };
        return page(c, entryPage(shown, name, shownEntry, why), 409);
      }
    }),
  );

  routes.post(
    '/entries/:entry/delete',
    withCollection(async (c, { site, collection, shown }) => {
      const name = c.req.param('entry') ?? '';
      try {
        const version = await formText(c, 'version');
        await collections.remove({ site, collection, name }, version, authorOf(site));
        return c.redirect(collectionPath(site.name, shown.name), 303);
      } catch (error) {
        const entries = await collections.list(site, collection).catch(() => []);
        return page(c, collectionPage(shown, entries, problemIn(error)), 409);
      }
    }),
  );

  return routes;
}

async function contentFrom(c: PersonContext, collection: Collection): Promise<EntryContent> {
  const form = await c.req.parseBody();
  const fields: Record<string, string> = {};
  for (const name of Object.keys(collection.fields)) {
    const value = form[`field-${name}`];
    // The config can have a field that it did not have when the form was opened. That one stays as it is.
    if (typeof value === 'string') fields[name] = oneLine(value);
  }
  return { fields, body: await formText(c, 'body') };
}

/** Everything that the person wrote, whatever the fields are. */
async function textsFrom(c: PersonContext): Promise<string[]> {
  if (c.req.method !== 'POST') return [];
  const form = Object.entries(await c.req.parseBody());
  return form.flatMap(([name, value]) =>
    (name === 'body' || name.startsWith('field-')) && typeof value === 'string' ? value : [],
  );
}

const authorOf = ({ ownerName }: Site) => ownerName ?? 'SiteWomp';

/** What the person can do something about. Anything else is a problem of SiteWomp. */
function problemIn(error: unknown): string {
  if (error instanceof SiteProblem) return error.message;
  throw error;
}
