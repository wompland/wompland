import { randomBytes } from 'node:crypto';

import { trashOf, type Collections, type Entry } from '../content/collections.ts';
import { ownText, tagsIn } from '../content/post-kinds.ts';
import type { Collection } from '../site-config.ts';
import { collectionPage, VIEWS, type View } from '../ui/collection.ts';
import { byTime, summaryOf, type EntrySummary } from '../ui/entry-summary.ts';
import { entryPage, type ShownEntry } from '../ui/entry.ts';
import type { CollectionRoutesDeps } from './collection-routes.ts';
import type { Asked } from './own-collection.ts';
import { pageSender, type PersonContext } from './own-site.ts';

const ENTRIES_ON_A_PAGE = 50;
/** How many tags and such a page offers. */
const MAX_KNOWN = 500;

/** Answers with the list of a collection, or with one entry to edit. */
export class CollectionPages {
  readonly #collections: Collections;
  readonly #page: ReturnType<typeof pageSender>;

  constructor({ collections, config }: CollectionRoutesDeps) {
    this.#collections = collections;
    this.#page = pageSender(config.signIn.issuer);
  }

  async showList(c: PersonContext, asked: Asked, problem?: string): Promise<Response> {
    const { shown, site, name, collection, timeZone } = asked;
    const now = Temporal.Now.instant();
    const summaries = async (from: Collection | undefined) =>
      from === undefined
        ? []
        : await this.#collections.list(site, from, (entry) => summaryOf(from, entry, now));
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
    return this.#page(c, collectionPage(shown, list), problem === undefined ? 200 : 409);
  }

  async showEntry(
    c: PersonContext,
    asked: Asked,
    entry: Pick<ShownEntry, 'content' | 'kind' | 'saved' | 'notSaved' | 'slug'>,
  ): Promise<Response> {
    const { shown, site, name, collection, timeZone, config: siteConfig } = asked;
    const nonce = randomBytes(16).toString('base64');
    const known = new KnownValues(['tags', 'categories']);
    if (collection.type === 'posts') {
      await this.#collections.list(site, collection, ({ data }) => known.add(data));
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
    return this.#page(c, body, entry.notSaved === undefined ? 200 : 409, nonce);
  }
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
