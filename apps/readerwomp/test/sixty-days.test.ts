import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import type { RiverFeed, SyncedPost } from '@wompland/domain';

import type { Post } from '../src/posts.ts';
import { DAY_MS, HOUR_MS } from '../src/time.ts';
import { ADA, EVERYTHING, guidOf, Lab } from './lab.ts';
import { listFeed } from './support.ts';

const DAYS = 60;
const HOURS_PER_STEP = 3;
const FEEDS = 8;

/** What Ada knows of a post: what she did with it, and when it came. */
interface Remembered {
  id: number;
  isRead: boolean;
  isStarred: boolean;
  receivedAt: number;
  readAt: number;
  isGone: boolean;
}

/** Ada's reader for a while, with everything that can go wrong at the times the seed gives. */
class Simulation {
  readonly lab: Lab;
  readonly #random: () => number;
  /** Everything RiverWomp ever had, by guid. */
  readonly #published = new Set<string>();
  readonly #remembered = new Map<string, Remembered>();
  /** The feeds that left the list, with the step they come back at. */
  readonly #away = new Map<RiverFeed, number>();
  /** The feeds whose posts may be out of sight until a sync works, by id. */
  #hidden = new Set<number>();
  readonly #dropped: SyncedPost[] = [];
  /** The feeds that ever left. RiverWomp did not offer their posts meanwhile. */
  readonly #everAway = new Set<number>();
  /** When Ada first saw each feed, by id. Only then can older posts of it start as read. */
  readonly #metAt = new Map<number, number>();
  readonly #happened: Record<string, number> = {};
  #lastSeen = new Date(0);
  #step = 0;

  constructor(path: string, seed: number) {
    this.#random = randomFrom(seed);
    this.lab = new Lab(path);
    this.lab.riverWomp.pageSize = 7;
    for (let n = 0; n < FEEDS; n++) {
      const feed = this.lab.addFeed(`https://feed${n}.example/`);
      for (let age = 0; age < 30; age += 3) this.#publish(feed, age);
    }
  }

  async run(): Promise<Record<string, number>> {
    for (this.#step = 0; this.#step < (DAYS * 24) / HOURS_PER_STEP; this.#step++) {
      this.lab.pass({ minutes: HOURS_PER_STEP * 60 });
      this.#riverWompWorks();
      this.#listChanges();
      await this.#syncWithTrouble();
      this.#adaReads();
      this.#check();
    }
    for (const feed of this.#away.keys()) this.#comeBack(feed);
    await this.#syncWell();
    this.#check();
    const known = [...this.#published].filter((guid) => !this.#remembered.has(guid));
    assert.deepEqual(known, [], 'These posts were never delivered');
    return this.#happened;
  }

  #riverWompWorks(): void {
    const { riverWomp, now } = this.lab;
    for (const feed of riverWomp.feeds) {
      if (this.#happens('new post', 0.3)) this.#publish(feed, this.#random() * 2);
    }
    for (const post of [...riverWomp.posts.values()]) {
      if (now.getTime() - Date.parse(post.publishedAt) > 30 * DAY_MS) {
        riverWomp.remove(post);
        this.#count('deleted by age');
        this.#dropped.push(post);
      } else if (this.#happens('edited', 0.01)) {
        riverWomp.edit(post, `<p>Edited at ${now.toISOString()}</p>`);
      }
    }
    if (this.#dropped.length > 0 && this.#happens('met again', 0.5)) {
      // A post without a date gets that of the day it is met.
      const [post] = this.#dropped.splice(this.#random() * this.#dropped.length, 1);
      riverWomp.meetAgain({ ...post!, publishedAt: now.toISOString() });
    }
    if (this.#happens('feed moved', 0.03)) {
      const feed = this.#anyOf(riverWomp.feeds);
      const listed = this.lab.list.feeds.find(({ feedUrl }) =>
        [feed.url, ...feed.formerUrls].includes(feedUrl),
      );
      riverWomp.moveFeed(feed, `https://moved${this.#step}.example/`);
      if (listed && this.#random() < 0.5) {
        listed.feedUrl = feed.url;
        // It looks like a new feed until RiverWomp says that it is the same one.
        this.#hidden.add(feed.id);
      }
      this.lab.changeList({});
    }
    if (this.#happens('cursor too old', 0.02)) riverWomp.forgetChanges();
  }

  #listChanges(): void {
    const { riverWomp, list } = this.lab;
    for (const [feed, step] of this.#away) if (step <= this.#step) this.#comeBack(feed);
    if (this.#away.size < 2 && this.#happens('feed left', 0.03)) {
      const feed = this.#anyOf(riverWomp.feeds);
      // Away twice with no sync in between can be over 30 days, and unread posts may go then.
      if (this.#hidden.has(feed.id)) return;
      const addresses: string[] = [feed.url, ...feed.formerUrls];
      this.lab.changeList({
        feeds: list.feeds.filter(({ feedUrl }) => !addresses.includes(feedUrl)),
      });
      riverWomp.dropFeed(feed);
      const steps = 1 + Math.floor(this.#random() * 25 * (24 / HOURS_PER_STEP));
      this.#away.set(feed, this.#step + steps);
      this.#hidden.add(feed.id);
      this.#everAway.add(feed.id);
    }
  }

  #comeBack(feed: RiverFeed): void {
    this.#away.delete(feed);
    this.lab.riverWomp.returnFeed(feed);
    this.lab.changeList({ feeds: [...this.lab.list.feeds, listFeed(feed.url)] });
  }

  async #syncWithTrouble(): Promise<void> {
    const { riverWomp, opmlWomp } = this.lab;
    if (this.#happens('RiverWomp away', 0.1)) riverWomp.failure = 503;
    if (this.#happens('OpmlWomp away', 0.1)) opmlWomp.failure = new Response('', { status: 502 });
    if (this.#happens('change while paging', 0.1)) this.#changeAtRequest(2);
    if (this.#happens('crash', 0.1)) await this.#crashAtRequest(1 + Math.floor(this.#random() * 5));
    else if (this.#happens('cut off', 0.1)) this.#failAtRequest(1 + Math.floor(this.#random() * 5));
    await this.lab.sync();
    const isAway = riverWomp.failure !== undefined || opmlWomp.failure !== undefined;
    riverWomp.onRequest = () => {};
    riverWomp.failure = undefined;
    opmlWomp.failure = undefined;
    if (!isAway) await this.#syncWell();
  }

  async #syncWell(): Promise<void> {
    await this.lab.sync();
    assert.deepEqual(
      [this.lab.state().opmlWomp, this.lab.state().riverWomp],
      [undefined, undefined],
    );
    this.#hidden = new Set([...this.#away.keys()].map(({ id }) => id));
    const contents = new Map(this.lab.posts('all').map((post) => [guidOf(post.link), post]));
    for (const { guid, feedId, contentHtml } of this.lab.riverWomp.posts.values()) {
      if (!this.lab.riverWomp.feeds.some(({ id }) => id === feedId)) continue;
      const post = contents.get(guid);
      if (post === undefined && this.#remembered.has(guid)) continue; // `#check` judges it.
      assert.equal(post?.contentHtml, contentHtml, `${guid} is missing or old`);
    }
    this.#checkCleanUp([...contents.keys()]);
  }

  /** A post that Ada is done with goes after 30 days, once RiverWomp does not have it. */
  #checkCleanUp(kept: string[]): void {
    const offered = new Set([...this.lab.riverWomp.posts.values()].map(({ guid }) => guid));
    const overdue = kept.filter((guid) => {
      const remembered = this.#remembered.get(guid);
      return remembered && !offered.has(guid) && this.#isDoneWith(remembered);
    });
    assert.deepEqual(overdue, [], 'These posts were not cleaned up');
  }

  async #crashAtRequest(number: number): Promise<void> {
    let left = number;
    const crashed = new Promise<void>((resolve) => {
      this.lab.riverWomp.onRequest = () => {
        if (--left > 0) return;
        resolve();
        return new Promise(() => {});
      };
    });
    await Promise.race([crashed, this.lab.sync()]);
    this.lab.crash();
    this.lab.riverWomp.onRequest = () => {};
  }

  #failAtRequest(number: number): void {
    let left = number;
    this.lab.riverWomp.onRequest = () => {
      if (--left === 0) throw new TypeError('fetch failed');
    };
  }

  #changeAtRequest(number: number): void {
    let left = number;
    this.lab.riverWomp.onRequest = () => {
      if (--left !== 0) return;
      this.#publish(this.#anyOf(this.lab.riverWomp.feeds), 0);
      const post = this.#anyOf([...this.lab.riverWomp.posts.values()]);
      this.lab.riverWomp.edit(post, '<p>Edited while paging</p>');
    };
  }

  #adaReads(): void {
    this.#notice();
    const { store, now } = this.lab;
    for (const post of this.lab.posts('all')) {
      const remembered = this.#remembered.get(guidOf(post.link))!;
      if (!post.isRead && this.#happens('read', 0.05)) {
        store.posts.setRead(ADA, [post.id], true, now);
        Object.assign(remembered, { isRead: true, readAt: now.getTime() });
      } else if (post.isRead && this.#happens('unread', 0.002)) {
        store.posts.setRead(ADA, [post.id], false, now);
        remembered.isRead = false;
      }
      if (this.#happens(post.isStarred ? 'unstarred' : 'starred', post.isStarred ? 0.01 : 0.002)) {
        store.posts.setStarred(ADA, [post.id], !post.isStarred, now);
        remembered.isStarred = !post.isStarred;
      }
    }
    if (this.#happens('all read', 0.02)) this.#marksAllRead();
    this.#lastSeen = store.posts.newestArrival(ADA);
  }

  /** From a page that she opened a step ago. */
  #marksAllRead(): void {
    const { store, now } = this.lab;
    store.posts.markAllRead(ADA, EVERYTHING, this.#lastSeen, now);
    for (const { link, receivedAt } of this.lab.posts('all')) {
      const remembered = this.#remembered.get(guidOf(link))!;
      if (receivedAt <= this.#lastSeen && !remembered.isRead) {
        Object.assign(remembered, { isRead: true, readAt: now.getTime() });
      }
    }
  }

  /** Takes in the posts that Ada sees for the first time. */
  #notice(): void {
    for (const post of [...this.lab.posts('all'), ...this.lab.posts('starred')]) {
      const guid = guidOf(post.link);
      if (this.#remembered.has(guid)) continue;
      assert.ok(this.#published.has(guid));
      const now = this.lab.now.getTime();
      const metAt = this.#metAt.get(feedIdOf(guid)) ?? now;
      this.#metAt.set(feedIdOf(guid), metAt);
      const isRecent = now - post.publishedAt.getTime() < 2 * DAY_MS;
      if (isRecent || now - metAt > DAY_MS) assert.equal(post.isRead, false, `${guid} is new`);
      this.#remembered.set(guid, {
        ...{ id: post.id, isRead: post.isRead, isStarred: post.isStarred, isGone: false },
        ...{ receivedAt: post.receivedAt.getTime(), readAt: post.receivedAt.getTime() },
      });
    }
  }

  /** Every post is as Ada left it, and only those are gone that may be. */
  #check(): void {
    this.#notice();
    const seen = new Map<string, Post>();
    for (const post of [...this.lab.posts('all'), ...this.lab.posts('starred')]) {
      seen.set(guidOf(post.link), post);
    }
    const unread = new Set(this.lab.guids('unread'));
    const offered = new Map(
      [...this.lab.riverWomp.posts.values()].map((post) => [post.guid, post]),
    );
    for (const [guid, remembered] of this.#remembered) {
      const post = seen.get(guid);
      if (post !== undefined) {
        assert.equal(remembered.isGone, false, `${guid} came back`);
        const { id, isRead, isStarred } = remembered;
        assert.deepEqual([post.id, post.isRead, post.isStarred], [id, isRead, isStarred], guid);
        if (!this.#hidden.has(feedIdOf(guid))) assert.equal(unread.has(guid), !isRead, guid);
      } else if (!this.#hidden.has(feedIdOf(guid)) && !remembered.isGone) {
        this.#mayBeGone(guid, remembered, offered.get(guid));
        remembered.isGone = true;
        this.#count('cleaned up');
      }
    }
  }

  #mayBeGone(guid: string, remembered: Remembered, offered: SyncedPost | undefined): void {
    const isOffered = offered !== undefined && !this.#everAway.has(offered.feedId);
    const mayBe = this.#isDoneWith(remembered) && !isOffered;
    assert.ok(mayBe, `${guid} is lost: ${JSON.stringify(remembered)}`);
  }

  #isDoneWith({ isRead, isStarred, receivedAt, readAt }: Remembered): boolean {
    const longAgo = this.lab.now.getTime() - 30 * DAY_MS;
    return isRead && !isStarred && receivedAt < longAgo && readAt < longAgo;
  }

  #publish(feed: RiverFeed, daysAgo: number): void {
    const guid = `${feed.id}/${this.#published.size}`;
    this.#published.add(guid);
    const publishedAt = new Date(this.lab.now.getTime() - daysAgo * 24 * HOUR_MS);
    this.lab.riverWomp.publish(feed, guid, publishedAt);
  }

  #anyOf<T>(things: T[]): T {
    return things[Math.floor(this.#random() * things.length)]!;
  }

  #happens(what: string, chance: number): boolean {
    const does = this.#random() < chance;
    if (does) this.#count(what);
    return does;
  }

  #count(what: string): void {
    this.#happened[what] = (this.#happened[what] ?? 0) + 1;
  }
}

const feedIdOf = (guid: string) => Number(guid.split('/')[0]);

/** The mulberry32 generator, so that a seed gives the same 60 days again. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

it('loses no post and brings none back in 60 days of trouble', async (test) => {
  const seed = Number(process.env.SEED ?? Math.floor(Math.random() * 1_000_000));
  test.diagnostic(`Run it again with SEED=${seed}`);
  const folder = mkdtempSync(join(tmpdir(), 'readerwomp-'));
  const simulation = new Simulation(join(folder, 'readerwomp.db'), seed);
  test.mock.method(console, 'error', () => {});
  try {
    test.diagnostic(JSON.stringify(await simulation.run()));
  } finally {
    simulation.lab.store.close();
    rmSync(folder, { recursive: true });
  }
});
