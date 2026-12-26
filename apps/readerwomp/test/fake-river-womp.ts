import type {
  NewRiver,
  PersonScope,
  RiverFeed,
  RiverFeeds,
  RiverPostPage,
  SyncedPost,
  Url,
} from '@wompland/domain';
import { TokenRefusedError, type FetchWithToken, type Grant } from '@wompland/oidc-client';

import type { Clock } from '../src/time.ts';

interface Change {
  /** Goes up with every change, and is what a cursor counts. */
  at: number;
}

interface FakeRiver {
  id: string;
  listUrl: string;
  /** Whether ReaderWomp made it. */
  isOurs: boolean;
}

/**
 * RiverWomp's API for Ada's rivers, which all have the same feeds and posts. The feeds can be made
 * to change, move and disappear at any moment, also between two pages.
 */
export class FakeRiverWomp {
  /** Ada has one from the start, with the id `river`. */
  rivers: FakeRiver[] = [
    { id: 'river', listUrl: 'https://opml.example/l/list.opml', isOurs: true },
  ];
  /** Whether RiverWomp gets the list at an address when it asks for it. */
  canRead: (listUrl: string) => boolean = () => true;
  readonly feeds: RiverFeed[] = [];
  readonly posts = new Map<number, SyncedPost & Change>();
  checkedAt: string | null = '2026-12-01T00:00:00.000Z';
  error: string | null = null;
  /** The most posts on a page, whatever is asked for. A page is limited in bytes too. */
  pageSize = 200;
  /** By the feed's address. RiverWomp does not know the ones that are not here. */
  readonly icons = new Map<string, Uint8Array<ArrayBuffer> | 'none'>();
  /** What AuthWomp refuses every token with, when set. */
  refusal: string | undefined;
  /** The status RiverWomp answers everything with, when set. */
  failure: number | undefined;
  /** What RiverWomp does when it is asked to read a river's list and a new feed. */
  onRefresh: (feedUrl: string) => void | Promise<void> = () => {};
  /** Called with the path of each request, before it is answered. */
  onRequest: (path: string) => void | Promise<void> = () => {};
  readonly #removed: ({ id: number; feedId: number } & Change)[] = [];
  readonly #clock: Clock;
  #changes = 0;
  #oldestCursor = 0;
  #lastFeedId = 0;
  #lastPostId = 0;
  #lastRiverId = 0;

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  readonly forPerson = (grant: Grant, scope: PersonScope): FetchWithToken => {
    return async (path, { method = 'GET', body = '' } = {}) => {
      await this.onRequest(path);
      if (this.refusal !== undefined) throw new TokenRefusedError(this.refusal, 'refused');
      if (this.failure !== undefined) return new Response('', { status: this.failure });
      const needed = method === 'GET' ? 'riverwomp.rivers.read' : 'riverwomp.rivers.write';
      if (scope !== needed) return new Response('', { status: 403 });
      const { pathname, searchParams } = new URL(path, 'https://river.example');
      if (pathname === '/api/icon') return this.#icon(searchParams.get('url')!);
      const isAdas = grant.refreshToken === 'connection of ada';
      const [, id, part] = /^\/api\/rivers\/([^/]+)(?:\/(\w+))?$/.exec(pathname) ?? [];
      const river = this.rivers.find((one) => one.id === id);
      if (isAdas && river && part === 'refresh' && method === 'POST') {
        await this.onRefresh((JSON.parse(body) as { feedUrl: string }).feedUrl);
        return new Response(null, { status: 204 });
      }
      if (isAdas && pathname === '/api/rivers' && method === 'POST') {
        return this.#follow((JSON.parse(body) as NewRiver).listUrl);
      }
      if (isAdas && method === 'DELETE') return this.#remove(river);
      if (isAdas && river && part === 'feeds') return Response.json(this.#feeds());
      if (isAdas && river && part === 'posts') return this.#page(searchParams);
      return Response.json({ error: 'no-such-river' }, { status: 404 });
    };
  };

  addFeed(url: string, included?: { folder: string; from: string }): RiverFeed {
    const feed: RiverFeed = {
      id: ++this.#lastFeedId,
      url: url as Url,
      formerUrls: [],
      title: `River title of ${url}`,
      siteUrl: null,
      folders: included ? [{ title: included.folder, includedFrom: included.from as Url }] : [],
      error: null,
    };
    this.feeds.push(feed);
    return feed;
  }

  /** The list lost the feed. Its posts are not reported as removed. */
  dropFeed(feed: RiverFeed): void {
    this.feeds.splice(this.feeds.indexOf(feed), 1);
  }

  /** The list has the feed again. What RiverWomp holds of it is delivered again. */
  returnFeed(feed: RiverFeed): void {
    this.feeds.push(feed);
    for (const post of this.postsOf(feed)) post.at = ++this.#changes;
  }

  moveFeed(feed: RiverFeed, url: string): void {
    feed.formerUrls.push(feed.url);
    feed.url = url as Url;
  }

  postsOf(feed: RiverFeed): (SyncedPost & Change)[] {
    return [...this.posts.values()].filter(({ feedId }) => feedId === feed.id);
  }

  /** A guid is the post's link too, so that a test can tell which post it sees. */
  publish(feed: RiverFeed, guid: string, publishedAt = this.#clock()): SyncedPost {
    const now = this.#clock().toISOString();
    const post = {
      id: ++this.#lastPostId,
      feedId: feed.id,
      guid,
      title: `Title of ${guid}`,
      author: null,
      link: `https://post.example/${guid}` as Url,
      contentHtml: `<p>${guid}</p>`,
      enclosure: null,
      publishedAt: publishedAt.toISOString(),
      receivedAt: now,
      updatedAt: now,
      at: ++this.#changes,
    };
    this.posts.set(post.id, post);
    return post;
  }

  edit(post: SyncedPost, contentHtml: string): void {
    const updatedAt = this.#clock().toISOString();
    this.posts.set(post.id, { ...post, contentHtml, updatedAt, at: ++this.#changes });
  }

  remove({ id, feedId }: SyncedPost): void {
    this.posts.delete(id);
    this.#removed.push({ id, feedId, at: ++this.#changes });
  }

  /** Deletes a post and meets it again in its feed. */
  meetAgain(post: SyncedPost): SyncedPost {
    this.remove(post);
    const again = { ...post, id: ++this.#lastPostId, at: ++this.#changes };
    this.posts.set(again.id, again);
    return again;
  }

  /** Every cursor given out so far is too old, and what was removed is not known any more. */
  forgetChanges(): void {
    this.#oldestCursor = ++this.#changes;
    this.#removed.length = 0;
  }

  #follow(listUrl: string): Response {
    const existing = this.rivers.find((river) => river.listUrl === listUrl);
    const river = existing ?? { id: `river-${++this.#lastRiverId}`, listUrl, isOurs: true };
    if (existing === undefined) this.rivers.push(river);
    const list = this.canRead(listUrl)
      ? { state: 'read' }
      : { state: 'not-found', message: 'No list' };
    return Response.json(
      { id: river.id, removable: river.isOurs, list },
      { status: existing === undefined ? 201 : 200 },
    );
  }

  #remove(river: FakeRiver | undefined): Response {
    if (river?.isOurs === false) return Response.json({ error: 'not-removable' }, { status: 409 });
    this.rivers = this.rivers.filter((one) => one !== river);
    return new Response(null, { status: 204 });
  }

  #icon(feedUrl: string): Response {
    const icon = this.icons.get(feedUrl);
    if (icon === undefined) return new Response('', { status: 202 });
    if (icon === 'none') return new Response(null, { status: 204 });
    return new Response(icon, { headers: { 'content-type': 'image/png' } });
  }

  #feeds(): RiverFeeds {
    return { checkedAt: this.checkedAt, error: this.error, feeds: this.feeds };
  }

  #page(query: URLSearchParams): Response {
    const cursor = query.get('after');
    // A cursor says how far it is, and when it was given: that decides whether it is too old.
    const [after = 0, givenAt = 0] = cursor?.split(' ').map(Number) ?? [];
    if (cursor !== null && givenAt < this.#oldestCursor) {
      return Response.json({ error: 'cursor-too-old' }, { status: 410 });
    }
    const isInRiver = ({ feedId, at }: { feedId: number; at: number }) =>
      at > after && this.feeds.some(({ id }) => id === feedId);
    const changed = [...this.posts.values()].filter(isInRiver).sort((a, b) => a.at - b.at);
    const posts = changed.slice(0, Math.min(this.pageSize, Number(query.get('limit'))));
    const more = posts.length < changed.length;
    const end = more ? posts.at(-1)!.at : this.#changes;
    const removed = this.#removed.filter((post) => isInRiver(post) && post.at <= end);
    return Response.json({
      posts: posts.map(({ at: _, ...post }) => post),
      removed: removed.map(({ id }) => id),
      cursor: `${end} ${this.#changes}`,
      more,
    } satisfies RiverPostPage);
  }
}
