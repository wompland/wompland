import { randomBytes } from 'node:crypto';
import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import type { Config } from '../config.ts';
import {
  addressOn,
  pagePathOf,
  refuseTaken,
  settledAddress,
  TakenPaths,
} from '../content/addresses.ts';
import { trashOf, type Entry } from '../content/collections.ts';
import { BuildIsRunning } from '../content/content-files.ts';
import { kindWithId, ownText, tagsIn } from '../content/post-kinds.ts';
import type { Sites } from '../db/sites.ts';
import type { Collection } from '../site-config.ts';
import { SiteProblem } from '../site-problem.ts';
import type { Site, SiteName } from '../site.ts';
import { TurnsByName } from '../turns.ts';
import { collectionPath } from '../ui/admin.ts';
import {
  collectionPage,
  entryPath,
  publishingPage,
  unreadablePage,
  VIEWS,
  type View,
} from '../ui/collection.ts';
import { byTime, summaryOf, type EntrySummary } from '../ui/entry-summary.ts';
import { entryPage, notSavedPage, type NotSaved, type ShownEntry } from '../ui/entry.ts';
import {
  bodyIn,
  lastText,
  newName,
  refuseIncomplete,
  seenIn,
  sentData,
  typedEntry,
  type SentEntry,
} from './entry-form.ts';
import { pageSender, siteFinder, type PersonContext } from './own-site.ts';
import {
  authorOf,
  problemIn,
  siteContentReader,
  type SiteContent,
  type SiteContentDeps,
} from './site-content.ts';

const ENTRIES_ON_A_PAGE = 50;
/** How many tags and such a page offers. */
const MAX_KNOWN = 500;
/** For how long a save waits for a build. Most of them take seconds. */
const SAVE_WAITS_MS = 60_000;

export interface CollectionRoutesDeps extends SiteContentDeps {
  sites: Sites;
  config: Pick<Config, 'signIn'>;
}

interface Asked extends SiteContent {
  site: Site;
  /** The name of the collection in the config. */
  name: string;
  collection: Collection;
}
type CollectionHandler = (c: PersonContext, asked: Asked) => Response | Promise<Response>;

/** Where a person edits the content of their sites. */
export function collectionRoutes(deps: CollectionRoutesDeps): Hono<OidcEnv> {
  const { sites, collections, publisher, config } = deps;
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

  const showList = async (c: PersonContext, asked: Asked, problem?: string) => {
    const { shown, site, name, collection, timeZone } = asked;
    const now = Temporal.Now.instant();
    const summaries = async (from: Collection | undefined) =>
      from === undefined
        ? []
        : await collections.list(site, from, (entry) => summaryOf(from, entry, now));
    const all = await summaries(collection);
    const trash = await summaries(trashOf(collection));
    const query = (key: string) => (c.req.query(key) ?? '').trim();
    const view = VIEWS.find((one) => one === query('view')) ?? 'all';
    const filter = {
      view,
      words: query('q'),
      kind: query('kind'),
      tag: query('tag'),
      page: Math.max(1, Math.floor(Number(query('page'))) || 1),
    };
    const inView = (one: View) =>
      one === 'trash' ? trash : all.filter(({ status }) => one === 'all' || status === one);
    const found = inView(view)
      .filter((entry) => matches(entry, filter))
      .toSorted(byTime);
    const start = (filter.page - 1) * ENTRIES_ON_A_PAGE;
    const list = {
      name,
      collection,
      filter,
      counts: Object.fromEntries(VIEWS.map((one) => [one, inView(one).length])) as Record<
        View,
        number
      >,
      entries: found.slice(start, start + ENTRIES_ON_A_PAGE),
      pages: Math.ceil(found.length / ENTRIES_ON_A_PAGE),
      timeZone,
      problem,
    };
    return page(c, collectionPage(shown, list), problem === undefined ? 200 : 409);
  };

  const showEntry = async (
    c: PersonContext,
    asked: Asked,
    entry: Pick<ShownEntry, 'content' | 'kind' | 'saved' | 'notSaved' | 'slug'>,
  ) => {
    const { shown, site, name, collection, timeZone, config: siteConfig } = asked;
    const nonce = randomBytes(16).toString('base64');
    const known = new KnownValues(['tags', 'categories']);
    if (collection.type === 'posts') {
      await collections.list(site, collection, ({ data }) => known.add(data));
    }
    const body = entryPage(shown, {
      name,
      collection,
      timeZone,
      nonce,
      editor: siteConfig?.editor ?? 'visual',
      known: collection.type === 'posts' ? known.mostUsed() : {},
      ...entry,
    });
    return page(c, body, entry.notSaved === undefined ? 200 : 409, nonce);
  };

  const savedAs = (asked: Asked, entry: Entry): ShownEntry['saved'] => {
    const { collection, shown, settings } = asked;
    const { status } = summaryOf(collection, entry, Temporal.Now.instant());
    const isShown = status === 'published' || status === 'unlisted';
    const path = isShown ? pagePathOf(collection, entry, settings.wikiBase) : undefined;
    return { ...entry, status, address: path && addressOn(shown.address, path) };
  };

  const sentFrom = async (
    c: PersonContext,
    { collection, timeZone }: Asked,
    isNew: boolean,
  ): Promise<SentEntry> => {
    const form = await c.req.formData();
    const seen = isNew ? {} : seenIn(form);
    return { collection, timeZone, form, seen, isNew, now: Temporal.Now.instant() };
  };

  /** Where the other pages of the site are that readers can see. `name` is the entry that is asked about. */
  const takenBy = async ({ site, collection, shown, settings }: Asked, name: string) => {
    const paths = Object.values(shown.collections).map(async (one) => {
      const isOther = (entry: Entry) => one.folder !== collection.folder || entry.name !== name;
      const taken = await collections.list(site, one, (entry) => {
        if (entry.data.draft === true || !isOther(entry)) return undefined;
        const path = pagePathOf(one, entry, settings.wikiBase);
        return path && ownText(path);
      });
      return taken.filter((path) => path !== undefined);
    });
    return new TakenPaths((await Promise.all(paths)).flat());
  };

  const routes = new Hono<OidcEnv>().basePath('/sites/:name/collections/:collection');

  routes.get(
    '/',
    withCollection((c, asked) => showList(c, asked)),
  );

  routes.get(
    '/new',
    withCollection((c, asked) => {
      const kind = kindWithId(c.req.query('kind') ?? '');
      return showEntry(c, asked, { content: { data: {}, body: '' }, kind });
    }),
  );

  /** From the desk, where a person wrote something before they chose what it is. */
  routes.post(
    '/compose',
    withCollection(async (c, asked) => {
      const sent = await sentFrom(c, asked, true);
      const kind = kindWithId(lastText(sent.form, 'kind') ?? '');
      const text = bodyIn(sent.form).trim();
      const [, url, rest = ''] = /^(https?:\/\/\S+)\s*([\s\S]*)$/.exec(text) ?? [];
      if (kind?.relation !== undefined && url !== undefined) {
        const content = { data: { [kind.relation]: url }, body: rest };
        return showEntry(c, asked, { content, kind });
      }
      const isTitle = kind?.id === 'article' && text !== '' && !text.includes('\n');
      const content = isTitle ? { data: { title: text }, body: '' } : { data: {}, body: text };
      return showEntry(c, asked, { content, kind });
    }),
  );

  routes.post(
    '/new',
    withTurn(async (c, asked) => {
      const { site, collection, name, timeZone } = asked;
      const sent = await sentFrom(c, asked, true);
      try {
        const data = sentData(sent);
        refuseIncomplete(sent, data);
        const after = { name: newName(sent, data), data };
        const taken = await takenBy(asked, '');
        const isNamed = (lastText(sent.form, 'slug') ?? '').trim() !== '';
        const move = { collection, timeZone, before: undefined, after, isNamed, taken };
        const address = settledAddress(move);
        const entry = {
          name: after.name,
          data: { ...data, ...address },
          body: bodyIn(sent.form),
          canRename: collection.type === 'posts',
        };
        const added = await collections.add(site, collection, entry, authorOf(site));
        return c.redirect(entryPath(site.name, name, added), 303);
      } catch (error) {
        const notSaved = { problem: problemIn(error) };
        const kind = kindWithId(lastText(sent.form, 'kind') ?? '');
        const slug = lastText(sent.form, 'slug') ?? '';
        return showEntry(c, asked, { content: typedEntry(sent, {}), kind, slug, notSaved });
      }
    }),
  );

  routes.get(
    '/entries/:entry',
    withCollection(async (c, asked) => {
      const name = c.req.param('entry') ?? '';
      try {
        const entry = await collections.open({ ...asked, name });
        if (entry === undefined) return c.notFound();
        return await showEntry(c, asked, { content: entry, saved: savedAs(asked, entry) });
      } catch (error) {
        if (error instanceof BuildIsRunning) throw error;
        return showList(c, asked, `${name}.md cannot be opened. ${problemIn(error)}`);
      }
    }),
  );

  routes.post(
    '/entries/:entry',
    withTurn(async (c, asked) => {
      const { site, collection, timeZone } = asked;
      const place = { ...asked, name: c.req.param('entry') ?? '' };
      const { name } = place;
      const sent = await sentFrom(c, asked, false);
      const version = lastText(sent.form, 'version') ?? '';
      try {
        const taken = await takenBy(asked, name);
        const data = (current: Entry['data']) => {
          const changes = sentData(sent);
          const after = { name, data: { ...current, ...changes } };
          refuseIncomplete(sent, after.data);
          const before = current.draft === true ? undefined : { name, data: current };
          const move = { collection, timeZone, before, after, isNamed: false, taken };
          return { ...changes, ...settledAddress(move) };
        };
        await collections.change(place, { version, data, body: bodyIn(sent.form) }, authorOf(site));
        return c.redirect(entryPath(site.name, asked.name, place.name), 303);
      } catch (error) {
        const problem = problemIn(error);
        // Nobody should lose what they wrote. Whoever saves again has seen what they replace.
        const current = await collections.open(place).catch(() => undefined);
        const content = typedEntry(sent, current?.data ?? {});
        const isOld = current !== undefined && current.version !== version;
        const notSaved: NotSaved = { problem, replaces: isOld ? current : undefined };
        const saved = current ?? { name, version, data: sent.seen, body: '' };
        return showEntry(c, asked, { content, saved: savedAs(asked, saved), notSaved });
      }
    }),
  );

  /** Changes where an entry is, and shows the list again. */
  const act = (work: (asked: Asked, entry: string, version: string) => Promise<void>) =>
    withTurn(async (c, asked) => {
      const version = lastText(await c.req.formData(), 'version') ?? '';
      try {
        await work(asked, c.req.param('entry') ?? '', version);
        return c.redirect(collectionPath(asked.site.name, asked.name), 303);
      } catch (error) {
        return showList(c, asked, problemIn(error));
      }
    });

  routes.post(
    '/entries/:entry/delete',
    act((asked, name, version) => {
      const { site, collection } = asked;
      const trash = trashOf(collection);
      const place = { site, collection, name };
      if (trash === undefined) return collections.remove(place, version, authorOf(site));
      return collections.move(place, trash, version, authorOf(site));
    }),
  );

  routes.post(
    '/trash/:entry/restore',
    act(async (asked, name, version) => {
      const { site, collection, settings } = asked;
      const trash = trashOf(collection);
      if (trash === undefined) return;
      const place = { site, collection: trash, name };
      const entry = await collections.open(place);
      if (entry !== undefined && entry.data.draft !== true) {
        const path = pagePathOf(collection, entry, settings.wikiBase);
        refuseTaken(path, await takenBy(asked, ''));
      }
      await collections.move(place, collection, version, authorOf(site));
    }),
  );

  routes.post(
    '/trash/:entry/delete',
    act(async ({ site, collection }, name, version) => {
      const trash = trashOf(collection);
      if (trash === undefined) return;
      await collections.remove({ site, collection: trash, name }, version, authorOf(site));
    }),
  );

  return routes;
}

function matches(
  { title, source, tags, kind }: EntrySummary,
  filter: { words: string; kind: string; tag: string },
): boolean {
  const text = [title, source, ...tags].join(' ').toLowerCase();
  const words = filter.words.toLowerCase().split(/\s+/);
  return (
    words.every((word) => text.includes(word)) &&
    (filter.kind === '' || kind?.id === filter.kind) &&
    (filter.tag === '' || tags.includes(filter.tag))
  );
}

/** What the entries have in fields such as the tags, to offer it for another one. */
class KnownValues {
  readonly #counts: Record<string, Map<string, number>>;

  constructor(names: string[]) {
    this.#counts = Object.fromEntries(names.map((name) => [name, new Map<string, number>()]));
  }

  add(data: Entry['data']): void {
    for (const [name, counts] of Object.entries(this.#counts)) {
      for (const value of tagsIn(data[name]).map(ownText)) {
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }
  }

  mostUsed(): Record<string, string[]> {
    return Object.fromEntries(
      Object.entries(this.#counts).map(([name, counts]) => {
        const all = [...counts].toSorted((a, b) => b[1] - a[1]);
        return [name, all.slice(0, MAX_KNOWN).map(([value]) => value)];
      }),
    );
  }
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
