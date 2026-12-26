import { ANYONE, openStore, type Store } from '../../src/db/store.ts';
import { ownerId, type OwnerId } from '../../src/owner.ts';
import type { RiverDraft } from '../../src/river-draft.ts';
import type { Subscription } from '../../src/types.ts';
import { ago } from './http-app.ts';
import { PNG_ICON } from './icons.ts';

export const ada = ownerId('id-ada');
export const bob = ownerId('id-bob');

/** A word in everything that only Ada may read. */
export const CANARY = 'canary';

/** The address of each kind of thing that only Ada's private river uses. */
export const SECRET = {
  list: 'https://secret.example/list.opml?key=s3',
  include: 'https://secret.example/include.opml?key=s4',
  feed: 'https://secret.example/feed.xml?key=s5',
  /** Where `feed` was before it moved. */
  oldFeed: 'https://secret.example/old.xml?key=s6',
  /** Where `SHARED_FEED` was when only the private river had it. */
  oldShared: 'https://secret.example/shared.xml?key=s7',
  failing: 'https://secret.example/failing.xml?key=s8',
  /** Ada's private list in OpmlWomp, which RiverWomp reads with its own token. */
  privateList: 'https://secret.example/l/ada/private.opml?key=s9',
  privateFeed: 'https://secret.example/private.xml?key=s10',
};
export const SHARED_FEED = 'https://open.example/feed.xml';
export const PUBLIC_LIST = 'https://open.example/list.opml';

export const draft = (slug: string, opmlUrl: string, isPrivate = false): RiverDraft => ({
  slug,
  opmlUrl,
  title: null,
  description: null,
  isPrivate,
});

/** Stores a list as its first fetch would, with a post in each feed. */
export function fillList(store: Store, opmlUrl: string, word: string, feeds: string[]): void {
  const outlines = feeds.map((xmlUrl, position) => ({
    xmlUrl,
    title: `${word} outline`,
    description: `${word} description`,
    folders: [{ title: `${word} folder`, position }],
  }));
  store.lists.recordFetched(opmlUrl, { head: { title: `${word} head` }, outlines }, ago(1));
  for (const url of feeds) {
    const isPublic = store.visibility.visibleFeed(url, ANYONE) !== undefined;
    const item = { guid: url, title: `${isPublic ? 'open' : word} post`, pubDate: ago(1) };
    store.feeds.recordFetched(
      url,
      { items: [item] },
      { now: ago(0), nextCheckAt: ago(0), oldestAllowed: ago(24 * 30) },
    );
  }
}

/** A confirmed rssCloud registration, as private rivers have too. */
const registration = (resourceUrl: string): Subscription => ({
  resourceUrl,
  protocol: 'rsscloud',
  endpoint: 'https://cloud.example/pleaseNotify',
  topic: resourceUrl,
  secret: '',
  whenConfirmed: ago(1),
  expiresAt: ago(-24),
  lastAttemptAt: ago(1),
  lastError: null,
});

/** Ada has a private river, and Bob a public one with one of its feeds. */
export function seedPrivateRiver(): { store: Store; riverId: string } {
  const store = openStore(':memory:');
  store.usernames.recordUsername(ada, 'ada', 100);
  store.usernames.recordUsername(bob, 'bob', 100);
  store.rivers.create(bob, draft('open', PUBLIC_LIST));
  const { id } = store.rivers.create(ada, {
    ...draft('mine', SECRET.list, true),
    description: `${CANARY} notes`,
  });
  store.rivers.create(ada, draft('own', SECRET.privateList, true));
  store.lists.sync(store.rivers.opmlUrls(), ago(2));
  store.icons.syncSites(ago(2));
  fillList(store, SECRET.list, CANARY, [SECRET.oldFeed, SECRET.oldShared, SECRET.failing]);
  store.feedAliases.move(SECRET.oldFeed, SECRET.feed, new Set([SECRET.oldFeed]));
  store.feedAliases.move(SECRET.oldShared, SHARED_FEED, new Set());
  const { copy } = store.keepPrivateFor(ada, SECRET.privateList, ago(2));
  if (copy === undefined) throw new Error('Ada has a river of it');
  fillList(store, copy.key, CANARY, [SECRET.privateFeed]);
  fillList(store, PUBLIC_LIST, 'open', [SHARED_FEED]);
  for (let n = 0; n < 5; n++) {
    const failure = { now: ago(1), nextCheckAt: ago(0), message: `${CANARY} error` };
    store.feeds.recordError(SECRET.failing, failure);
    store.lists.recordError(SECRET.list, failure);
    store.includes.record(
      SECRET.list,
      { url: SECRET.include, kind: 'error', message: CANARY },
      ago(1),
    );
  }
  for (const url of [SECRET.list, SECRET.feed, SECRET.failing, SECRET.privateFeed])
    store.subscriptions.put(registration(url));
  store.icons.syncSites(ago(0));
  store.icons.record('https://secret.example', { kind: 'image', image: PNG_ICON }, ago(-1));
  return { store, riverId: id };
}

/** Turns a river public or private, as its form does. */
export function setPrivate(store: Store, owner: OwnerId, slug: string, isPrivate: boolean): void {
  const river = store.rivers.findBySlug(owner, slug);
  if (river === undefined) throw new Error(`No river ${slug}`);
  store.rivers.update(owner, river.id, { ...river, isPrivate });
}
