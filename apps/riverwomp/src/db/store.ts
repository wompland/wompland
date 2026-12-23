import { RENDER_VERSION } from '../render/item-body.ts';
import type { IsoDate, ListMember } from '../types.ts';
import { Database } from './database.ts';
import { FeedAliasRepository } from './feed-aliases.ts';
import { FeedRepository } from './feeds.ts';
import { IconRepository } from './icons.ts';
import { IncludeRepository, type IncludeCheck } from './includes.ts';
import { ItemRepository } from './items.ts';
import { ListRepository, type FetchedList, type MemberChange } from './lists.ts';
import { ProblemRepository } from './problems.ts';
import { RiverRepository } from './rivers.ts';
import { SettingsRepository } from './settings.ts';
import { SubscriptionRepository } from './subscriptions.ts';
import { UsernameRepository } from './usernames.ts';
import { VisibilityRepository } from './visibility.ts';

export type { FeedPollState } from './feeds.ts';
export type { DueIcon, FeedIcon } from './icons.ts';
export type { FolderSummary, ListRow, MemberChange } from './lists.ts';
export type { River } from './rivers.ts';
export { ANYONE, type Viewer } from './visibility.ts';

/** A list's refresh: its document when fetched in full, else a 304. */
export interface ListRefresh {
  opmlUrl: string;
  fetched?: Omit<FetchedList, 'outlines'>;
  /** The list's members: its feeds and those of its includes. */
  outlines: ListMember[];
  includes: IncludeCheck[];
}

/** The setting that holds the RENDER_VERSION the stored bodies were built with. */
const RENDERED_WITH = 'render_version';

export interface SweepTimes {
  now: IsoDate;
  /** Items published before this are deleted. */
  itemsBefore: IsoDate;
  /** Feeds that left their last list before this are deleted. */
  feedsBefore: IsoDate;
  /** Swept guids no fetch has seen since this are forgotten. */
  tombstonesBefore: IsoDate;
}

export class Store {
  readonly rivers: RiverRepository;
  readonly usernames: UsernameRepository;
  readonly lists: ListRepository;
  readonly includes: IncludeRepository;
  readonly feeds: FeedRepository;
  readonly feedAliases: FeedAliasRepository;
  readonly items: ItemRepository;
  readonly subscriptions: SubscriptionRepository;
  readonly settings: SettingsRepository;
  readonly problems: ProblemRepository;
  readonly icons: IconRepository;
  readonly visibility: VisibilityRepository;
  private readonly db: Database;

  constructor(path: string) {
    this.db = new Database(path);
    this.rivers = new RiverRepository(this.db);
    this.usernames = new UsernameRepository(this.db);
    this.feedAliases = new FeedAliasRepository(this.db);
    this.visibility = new VisibilityRepository(this.db);
    this.lists = new ListRepository(this.db, this.feedAliases, this.visibility);
    this.includes = new IncludeRepository(this.db);
    this.items = new ItemRepository(this.db);
    this.feeds = new FeedRepository(this.db, this.items);
    this.subscriptions = new SubscriptionRepository(this.db);
    this.settings = new SettingsRepository(this.db);
    this.problems = new ProblemRepository(this.db);
    this.icons = new IconRepository(this.db);
    this.renderStaleBodies();
  }

  /** Deletes expired items, long-unlisted feeds and their push rows, and stale tombstones. */
  sweep(at: SweepTimes): { items: number; feeds: number } {
    return this.db.transaction(() => {
      const items = this.items.deletePublishedBefore(at.itemsBefore, at.now);
      this.items.forgetSweptBefore(at.tombstonesBefore);
      const feeds = this.feeds.deleteUnlistedBefore(at.feedsBefore);
      this.subscriptions.deleteOrphans();
      return { items, feeds };
    });
  }

  /**
   * Stores one list refresh at once: the list, or a 304 for it, its members, and what
   * was learned about each include. Writes nothing, and returns undefined, when the
   * last river naming the list went while it was being fetched.
   */
  recordListRefresh(refresh: ListRefresh, now: IsoDate): MemberChange | undefined {
    const { opmlUrl, fetched, outlines, includes } = refresh;
    return this.db.transaction(() => {
      if (!this.lists.get(opmlUrl)) return undefined;
      for (const check of includes) this.includes.record(opmlUrl, check, now);
      this.includes.retain(
        opmlUrl,
        includes.map((check) => check.url),
      );
      if (fetched) return this.lists.recordFetched(opmlUrl, { ...fetched, outlines }, now);
      this.lists.recordNotModified(opmlUrl, now);
      return this.lists.updateMembers(opmlUrl, outlines, now);
    });
  }

  /**
   * Bodies built by another RENDER_VERSION, or by a build from before it, are built
   * again from their rows, all or none. The work is one render of each stored item,
   * each bounded by the parser's limits, and it happens once for each version.
   */
  private renderStaleBodies(): void {
    const current = String(RENDER_VERSION);
    if (this.settings.get(RENDERED_WITH) === current) return;
    this.db.transaction(() => {
      this.items.renderAll();
      this.settings.set(RENDERED_WITH, current);
    });
  }

  close(): void {
    this.db.close();
  }
}

export function openStore(path: string): Store {
  return new Store(path);
}
