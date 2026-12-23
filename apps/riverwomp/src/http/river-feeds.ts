import type { RiverFeed, RiverFeeds, Url } from '@wompland/domain';

import type { ListCopy, ListRow, Store } from '../db/store.ts';
import { listReading } from '../list-reading.ts';
import { unescapeHtml } from '../parse/html.ts';
import { flattenList, type FeedPlace } from '../parse/includes.ts';

/** Every feed of a list as RiverWomp last read it, for the womp that copies their posts. */
export async function riverFeeds(store: Store, copy: ListCopy): Promise<RiverFeeds> {
  const list = store.lists.get(copy.key);
  if (!list?.whenChecked) return { checkedAt: null, error: null, feeds: [] };
  const reading = listReading(list);
  return {
    checkedAt: list.whenChecked,
    error: 'message' in reading ? reading.message : null,
    feeds: await feedsOf(store, copy, list),
  };
}

async function feedsOf(store: Store, copy: ListCopy, list: ListRow): Promise<RiverFeed[]> {
  const places = await placesByAddress(store, copy, list);
  const former = store.feedAliases.formerUrls(copy.key);
  return store.feeds.syncedFor(copy.key).map((feed) => {
    // An address that only private lists named is told to nobody whose list does not name it.
    const formerUrls = former
      .filter(({ feedUrl }) => feedUrl === feed.feedUrl)
      .filter(({ url, isPublic }) => isPublic || places.has(url))
      .map(({ url }) => url);
    const folders = [feed.feedUrl, ...formerUrls].flatMap((url) => places.get(url) ?? []);
    return {
      id: feed.id,
      url: href(feed.feedUrl),
      formerUrls: formerUrls.map(href),
      title: unescapeHtml(feed.title),
      siteUrl: feed.htmlUrl === '' ? null : (feed.htmlUrl as Url),
      folders: withoutRepeats(folders),
      error: feed.errorString,
    };
  });
}

/** Where the list, or a list it includes, has each address that it names. */
async function placesByAddress(
  { includes }: Store,
  { key, address }: ListCopy,
  { head, entries }: ListRow,
): Promise<Map<string, FeedPlace[]>> {
  const lastGoodCopy = (includeUrl: string) =>
    Promise.resolve(includes.get({ opmlUrl: key, includeUrl })?.opml ?? null);
  const { places } = await flattenList(
    { url: address, opml: { head, entries: entries ?? [] } },
    lastGoodCopy,
  );
  return places;
}

/** Lists write addresses as someone typed them. The womps compare them in this form. */
const href = (url: string): Url => new URL(url).href as Url;

const withoutRepeats = (places: FeedPlace[]): FeedPlace[] => [
  ...new Map(places.map((place) => [JSON.stringify(place), place])).values(),
];
