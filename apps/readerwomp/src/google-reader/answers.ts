import type { PostEnclosure, Url } from '@wompland/domain';

import { contentMarkup } from '../post-content.ts';
import type { FollowedFeed, Post } from '../posts.ts';
import { feedId, folderId, longPostId, STATE } from './ids.ts';

/** Only folders with a feed in them, or an app goes on showing a feed that left its folder. */
export function tagList(feeds: FollowedFeed[]): object {
  const titles = new Set(feeds.flatMap(foldersOf));
  const folders = [...titles].sort((a, b) => a.localeCompare(b));
  return {
    tags: [
      { id: STATE.starred },
      ...folders.map((title) => ({ id: folderId(title), type: 'folder' })),
    ],
  };
}

export function subscriptionList(feeds: FollowedFeed[]): object {
  return {
    subscriptions: feeds.map((feed) => ({
      id: feedId(feed.id),
      title: feed.title,
      categories: foldersOf(feed).map((title) => ({ id: folderId(title), label: title })),
      url: feed.url,
      ...(feed.siteUrl !== null && { htmlUrl: safeAddress(feed.siteUrl) }),
    })),
  };
}

/** One page of post ids. The last page has no `continuation`, or an app would ask for ever. */
export function itemRefs(ids: number[], continuation: number | undefined): object {
  return {
    // As text, which is how Google Reader sends them. An app refuses numbers.
    itemRefs: ids.map((id) => ({ id: String(id) })),
    ...(continuation !== undefined && { continuation: String(continuation) }),
  };
}

export function itemContents(
  posts: Post[],
  { titleOfFeed, now }: { titleOfFeed: (feedId: number) => string; now: Date },
): object {
  return {
    id: STATE.readingList,
    updated: inSeconds(now),
    items: posts.map((post) => item(post, titleOfFeed(post.feedId))),
  };
}

function item(post: Post, feedTitle: string): object {
  const { title, author, link, enclosure, receivedAt } = post;
  return {
    id: longPostId(post.id),
    crawlTimeMsec: String(receivedAt.getTime()),
    timestampUsec: String(receivedAt.getTime() * 1000),
    published: inSeconds(post.publishedAt),
    ...(title !== null && { title }),
    ...(author !== null && { author }),
    // Apps show this as markup, so it is cleaned as for ReaderWomp's own pages.
    summary: { content: contentMarkup(post.contentHtml) },
    alternate: link === null ? [] : [{ href: safeAddress(link), type: 'text/html' }],
    ...(enclosure !== null && { enclosure: [attachment(enclosure)] }),
    categories: [
      STATE.readingList,
      ...(post.isRead ? [STATE.read] : []),
      ...(post.isStarred ? [STATE.starred] : []),
    ],
    origin: { streamId: feedId(post.feedId), title: feedTitle },
  };
}

function attachment({ url, type, length }: PostEnclosure): object {
  return {
    href: safeAddress(url),
    ...(type !== null && { type }),
    ...(length !== null && { length }),
  };
}

/** An included list can have a folder with the title of one of the person's own. */
function foldersOf({ folders }: FollowedFeed): string[] {
  return [...new Set(folders.map(({ title }) => title))];
}

/** Without quotes and angle brackets, because an app can put an address in markup as it is. */
const safeAddress = (url: Url) => new URL(url).href;

const inSeconds = (date: Date) => Math.floor(date.getTime() / 1000);
