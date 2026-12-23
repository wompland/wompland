import type { RiverFeed, RiverFeedFolder, RiverFeeds, Url } from '@wompland/domain';

import type { ListContents } from './opml-lists.ts';

/** One feed, as OpmlWomp's list and RiverWomp's river together describe it. */
export interface JoinedFeed {
  /** Every address it is known by. The first is where it is now. */
  addresses: [Url, ...Url[]];
  title: string;
  siteUrl: Url | null;
  folders: RiverFeedFolder[];
  error: string | null;
  /** Its id in OpmlWomp's list. Null when only an included list has it. */
  listFeedId: string | null;
  /** Null while RiverWomp does not have it. */
  riverFeedId: number | null;
}

/**
 * Joins the two by address. The list says which feeds the person follows and in which folders.
 * The river says where a feed is now, and which feeds the included lists bring. A feed that only
 * the river has is one that the list just lost, or that it got while OpmlWomp cannot be asked.
 * It is kept with neither a list feed nor a folder, because its posts are delivered only once.
 */
export function joinFeeds(
  list: ListContents | undefined,
  river: RiverFeeds | undefined,
): JoinedFeed[] {
  const joined = joinedFromRiver(river?.feeds ?? []);
  const byAddress = new Map(joined.flatMap((feed) => feed.addresses.map((url) => [url, feed])));
  const folderTitles = new Map(list?.folders.map(({ id, title }) => [id, title]));
  for (const listFeed of list?.feeds ?? []) {
    const url = normalized(listFeed.feedUrl);
    let feed = byAddress.get(url);
    if (feed === undefined) {
      feed = newFeed(url);
      joined.push(feed);
      byAddress.set(url, feed);
    }
    if (feed.listFeedId === null) {
      feed.listFeedId = listFeed.id;
      feed.title = listFeed.title || feed.title;
      feed.siteUrl = listFeed.siteUrl ?? feed.siteUrl;
    }
    const folder = folderTitles.get(listFeed.folderId ?? '');
    if (folder !== undefined) feed.folders.push({ title: folder, includedFrom: null });
  }
  return joined;
}

/** Whether the person follows it, in their own list or an included one. */
export function isFollowed({ listFeedId, folders }: JoinedFeed): boolean {
  return listFeedId !== null || folders.length > 0;
}

function joinedFromRiver(feeds: RiverFeed[]): JoinedFeed[] {
  // An address that a feed left can be another feed's now. It is that one's.
  const taken = new Set(feeds.map(({ url }) => normalized(url)));
  return feeds.map(({ id, url, formerUrls, title, siteUrl, folders, error }) => {
    const former = formerUrls.map(normalized).filter((address) => !taken.has(address));
    former.forEach((address) => taken.add(address));
    return {
      addresses: [normalized(url), ...former],
      title: title || url,
      siteUrl,
      folders: folders.filter(({ includedFrom }) => includedFrom !== null),
      error,
      listFeedId: null,
      riverFeedId: id,
    };
  });
}

function newFeed(url: Url): JoinedFeed {
  return {
    addresses: [url],
    title: url,
    siteUrl: null,
    folders: [],
    error: null,
    listFeedId: null,
    riverFeedId: null,
  };
}

/** RiverWomp writes addresses as the URL parser does. A list has them as someone typed them. */
export const normalized = (url: Url): Url => new URL(url).href as Url;
