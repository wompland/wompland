import type { RiverFeeds } from '@wompland/domain';
import { log } from '@wompland/telemetry';

import type { Store } from './db/store.ts';
import type { Link } from './db/syncs.ts';
import { joinFeeds } from './joined-feeds.ts';
import { ListsError, type OpmlLists } from './opml-lists.ts';
import { RiverError, type OfferedPage, type Rivers } from './rivers.ts';
import type { Connection } from './setup.ts';
import type { Clock } from './time.ts';

/** What one sync reads at most, so that a long one does not keep other people waiting. */
const PAGES_PER_SYNC = 100;

export interface SyncDeps {
  store: Store;
  opmlLists: Pick<OpmlLists, 'contents'>;
  rivers: Pick<Rivers, 'feeds' | 'posts' | 'refresh'>;
  clock: Clock;
}

/** The person linked something else while a sync ran, or ReaderWomp is stopping. */
export class SyncOvertaken extends Error {}

/**
 * One sync of one person's feeds and posts. Each answer is stored in one transaction, a page of
 * posts together with the cursor after it. So a sync that is cut off anywhere, also by a crash,
 * goes on from there the next time.
 */
export class PersonSync {
  private readonly deps: SyncDeps;
  private readonly link: Link;
  private readonly connection: Connection;
  private readonly isStopping: () => boolean;

  constructor(
    deps: SyncDeps,
    {
      link,
      connection,
      isStopping,
    }: { link: Link; connection: Connection; isStopping: () => boolean },
  ) {
    this.deps = deps;
    this.link = link;
    this.connection = connection;
    this.isStopping = isStopping;
  }

  async run(): Promise<void> {
    const { syncs } = this.deps.store;
    this.keep(() => {
      syncs.begin(this.link);
      syncs.noteTry(this.link.person, this.deps.clock());
    });
    // One womp can be away while the other answers, and what did answer is of use.
    await this.syncList();
    await this.syncRiver();
  }

  /** Only the person's own feeds and folders, as OpmlWomp has them now. */
  async syncList(): Promise<void> {
    const { person, listId } = this.link;
    const { store, opmlLists, clock } = this.deps;
    this.keep(() => store.syncs.begin(this.link));
    try {
      const list = await opmlLists.contents(this.connection, listId);
      this.keep(() => {
        store.syncs.keepList(person, list);
        store.syncs.opmlWompAnswered(person);
        this.joinFeeds();
      });
    } catch (error) {
      if (!(error instanceof ListsError)) throw error;
      this.logNew(error, store.syncs.state(person).opmlWomp?.problem);
      this.keep(() => store.syncs.opmlWompFailed(person, error.problem, clock()));
    }
  }

  private async syncRiver(): Promise<void> {
    const { person } = this.link;
    const { store, clock } = this.deps;
    try {
      await this.syncRiverFeeds();
      await this.syncPosts();
      this.keep(() => store.syncs.riverWompAnswered(person));
    } catch (error) {
      if (!(error instanceof RiverError)) throw error;
      this.logNew(error, store.syncs.state(person).riverWomp?.problem);
      this.keep(() => store.syncs.riverWompFailed(person, error.problem, clock()));
    }
  }

  private async syncRiverFeeds(): Promise<RiverFeeds> {
    const { person, riverId } = this.link;
    const { syncs } = this.deps.store;
    const river = await this.deps.rivers.feeds(this.connection, riverId);
    this.keep(() => {
      const feeds = saysWhichFeeds(river) ? river.feeds : (syncs.river(person)?.feeds ?? []);
      syncs.keepRiver(person, { ...river, feeds });
      this.joinFeeds();
    });
    return river;
  }

  private async syncPosts(): Promise<void> {
    const { person, riverId } = this.link;
    const { syncs } = this.deps.store;
    let hasRestarted = false;
    for (let pages = 0; pages < PAGES_PER_SYNC; pages++) {
      const { cursor } = syncs.progress(person);
      const page = await this.deps.rivers.posts(this.connection, riverId, cursor);
      if (page === 'cursor-too-old') {
        if (hasRestarted) throw new RiverError('unavailable', 'RiverWomp refuses its own cursors');
        hasRestarted = true;
        this.keep(() => syncs.startFromTheBeginning(person));
        continue;
      }
      if (!this.hasFeedsOf(page) && !saysWhichFeeds(await this.syncRiverFeeds())) {
        throw new RiverError('unavailable', 'RiverWomp does not say which feed its posts are of');
      }
      this.keep(() => this.storePage(page));
      if (!page.more) return;
    }
  }

  private hasFeedsOf({ posts }: OfferedPage): boolean {
    const feeds = this.deps.store.feeds.byRiverFeedId(this.link.person);
    return posts.every(({ feedId }) => feeds.has(feedId));
  }

  /**
   * Leaves out the posts of a feed that left the list: when the feed is back, RiverWomp delivers
   * them again. Waiting for it to stop offering them would hold up every other feed.
   */
  private storePage({ posts, removed, cursor, more }: OfferedPage): void {
    const { person } = this.link;
    const { store, clock } = this.deps;
    const { pass, isWholePass } = store.syncs.progress(person);
    const now = clock();
    const feeds = store.feeds.byRiverFeedId(person);
    const known = posts.filter(({ feedId }) => feeds.has(feedId));
    store.syncedPosts.store(person, known, { feeds, pass, now });
    store.syncedPosts.stopOffering(person, removed);
    store.syncs.advance(person, cursor);
    if (more) return;
    if (isWholePass) store.syncedPosts.stopOfferingUnseen(person, pass);
    store.syncs.finish(person, now);
    // Not before the end: a post that was dropped can be offered again on the next page.
    store.syncedPosts.cleanUp(person, now);
  }

  private joinFeeds(): void {
    const { person } = this.link;
    const { syncs, feeds } = this.deps.store;
    const river = syncs.river(person);
    if (river !== undefined) {
      const ids = river.feeds.map(({ id }) => id);
      feeds.keepRiverFeeds(person, ids);
    }
    feeds.replace(person, joinFeeds(syncs.list(person), river), this.deps.clock());
  }

  /** Stores what `work` does at once, unless the person's list or river is another one by now. */
  private keep(work: () => void): void {
    if (this.isStopping()) throw new SyncOvertaken();
    const { store } = this.deps;
    store.transaction(() => {
      const { listId, river } = store.setups.of(this.link.person);
      if (listId !== this.link.listId || river?.id !== this.link.riverId) throw new SyncOvertaken();
      work();
    });
  }

  /** Logs a failure once, and not at every try while it lasts. */
  private logNew(error: ListsError | RiverError, last: string | undefined): void {
    if (error.problem !== last) log.error(`A sync failed: ${error.problem}`, error);
  }
}

/** A list that could not be read yet, or not now, has feeds that RiverWomp does not name. */
function saysWhichFeeds({ checkedAt, error, feeds }: RiverFeeds): boolean {
  return checkedAt !== null && (error === null || feeds.length > 0);
}
