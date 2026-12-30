import type { Database } from '@wompland/sqlite';

import { LIST_NO_LONGER_SHARED, LIST_NOT_FOUND } from '../list-reading.ts';
import type { OwnerId } from '../owner.ts';
import { RENDER_VERSION } from '../render/item-body.ts';
import type { IsoDate, ListMember } from '../types.ts';
import { ChangeRepository } from './changes.ts';
import { openDatabase } from './database.ts';
import { FeedAliasRepository } from './feed-aliases.ts';
import { FeedRepository } from './feeds.ts';
import { IconRepository } from './icons.ts';
import { IncludeRepository, type IncludeCheck } from './includes.ts';
import { ItemRepository } from './items.ts';
import { ListRepository, type FetchedList, type MemberChange } from './lists.ts';
import { PrivateListRepository, type ListCopy } from './private-lists.ts';
import { ProblemRepository } from './problems.ts';
import { RiverRepository } from './rivers.ts';
import { SettingsRepository } from './settings.ts';
import { SubscriptionRepository } from './subscriptions.ts';
import { UsernameRepository } from './usernames.ts';
import { VisibilityRepository } from './visibility.ts';

export type { ReadingPoint } from './changes.ts';
export type { FeedPollState } from './feeds.ts';
export type { DueIcon, FeedIcon } from './icons.ts';
export type { FolderSummary, ListRow, MemberChange } from './lists.ts';
export type { ListCopy } from './private-lists.ts';
export type { River } from './rivers.ts';
export { ANYONE, type Viewer } from './visibility.ts';

/** A list's refresh: its document when fetched in full, else a 304. */
export interface ListRefresh {
  /** The list's address, or the key of a private list's copy. */
  opmlUrl: string;
  fetched?: Omit<FetchedList, 'outlines'>;
  /** The list's members: its feeds and those of its includes. */
  outlines: ListMember[];
  includes: IncludeCheck[];
}

/** Why a list could not be read. */
export interface ListFailure {
  message: string;
  now: IsoDate;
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
  /** Items deleted before this are not told of any more. */
  removalsBefore: IsoDate;
}

export class Store {
  readonly rivers: RiverRepository;
  readonly usernames: UsernameRepository;
  readonly lists: ListRepository;
  readonly privateLists: PrivateListRepository;
  readonly includes: IncludeRepository;
  readonly feeds: FeedRepository;
  readonly feedAliases: FeedAliasRepository;
  readonly items: ItemRepository;
  readonly changes: ChangeRepository;
  readonly subscriptions: SubscriptionRepository;
  readonly settings: SettingsRepository;
  readonly problems: ProblemRepository;
  readonly icons: IconRepository;
  readonly visibility: VisibilityRepository;
  private readonly db: Database;

  constructor(path: string) {
    this.db = openDatabase(path);
    this.privateLists = new PrivateListRepository(this.db);
    this.rivers = new RiverRepository(this.db, this.privateLists);
    this.usernames = new UsernameRepository(this.db);
    this.feedAliases = new FeedAliasRepository(this.db);
    this.visibility = new VisibilityRepository(this.db, this.privateLists);
    this.lists = new ListRepository(this.db, {
      aliases: this.feedAliases,
      visibility: this.visibility,
      privateLists: this.privateLists,
    });
    this.includes = new IncludeRepository(this.db);
    this.items = new ItemRepository(this.db);
    this.changes = new ChangeRepository(this.db);
    this.feeds = new FeedRepository(this.db, this.items);
    this.subscriptions = new SubscriptionRepository(this.db);
    this.settings = new SettingsRepository(this.db);
    this.problems = new ProblemRepository(this.db);
    this.icons = new IconRepository(this.db);
    this.renderStaleBodies();
  }

  /**
   * Deletes expired items, long-unlisted feeds and their push rows, stale tombstones, and what
   * is known of items that were deleted long ago.
   */
  sweep(at: SweepTimes): { items: number; feeds: number } {
    return this.db.transaction(() => {
      const items = this.items.deletePublishedBefore(at.itemsBefore, at.now);
      this.items.forgetSweptBefore(at.tombstonesBefore);
      const feeds = this.feeds.deleteUnlistedBefore(at.feedsBefore);
      this.changes.forgetRemovalsBefore(at.removalsBefore);
      this.subscriptions.deleteOrphans();
      return { items, feeds };
    });
  }

  /**
   * Stores one list refresh at once: the list, or a 304 for it, its members, and what
   * was learned about each include. Writes nothing, and returns undefined, when the
   * last river naming the list went while it was being fetched. A list that everyone can
   * read has no private copies any more, so the feeds that only those had left too.
   */
  recordListRefresh(refresh: ListRefresh, now: IsoDate): MemberChange | undefined {
    const { opmlUrl, fetched, outlines, includes } = refresh;
    return this.db.transaction(() => {
      if (!this.lists.get(opmlUrl)) return undefined;
      const copies = this.privateLists.copiesOf(opmlUrl);
      const inCopies = copies.flatMap(({ key }) => this.lists.feedUrls(key));
      for (const { key } of copies) this.lists.delete(key, now);
      for (const check of includes) this.includes.record(opmlUrl, check, now);
      this.includes.retain(
        opmlUrl,
        includes.map((check) => check.url),
      );
      if (!fetched) this.lists.recordNotModified(opmlUrl, now);
      const change = fetched
        ? this.lists.recordFetched(opmlUrl, { ...fetched, outlines }, now)
        : this.lists.updateMembers(opmlUrl, outlines, now);
      const listed = new Set(this.lists.feedUrls(opmlUrl));
      const left = new Set([...change.left, ...inCopies.filter((url) => !listed.has(url))]);
      return { ...change, left: [...left] };
    });
  }

  /**
   * Acts on OpmlWomp's word that the list at `address` is private and whose it is. For everyone
   * else there is no list, whatever RiverWomp read there before. Returns the owner's copy to read
   * the list into, if they have a river of it, and the feeds that left the other copies.
   */
  keepPrivateFor(
    owner: OwnerId,
    address: string,
    now: IsoDate,
  ): { copy: ListCopy | undefined; left: string[] } {
    return this.db.transaction(() => {
      const others = this.privateLists.copiesOf(address).filter((copy) => copy.owner !== owner);
      const left = [
        ...this.lists.hide(address, { message: LIST_NOT_FOUND, now }),
        ...others.flatMap(({ key }) =>
          this.lists.hide(key, { message: LIST_NO_LONGER_SHARED, now }),
        ),
      ];
      this.rivers.makePrivate(owner, address);
      const follows = this.rivers
        .listFor(owner)
        .some(({ opmlUrl, isPrivate }) => isPrivate && opmlUrl === address);
      return { copy: follows ? this.privateLists.ensure(owner, address) : undefined, left };
    });
  }

  /** There is no list at `address` that RiverWomp may read. Returns the feeds that it had. */
  recordListMissing(address: string, now: IsoDate): string[] {
    return this.db.transaction(() => [
      ...this.lists.hide(address, { message: LIST_NOT_FOUND, now }),
      ...this.privateLists
        .copiesOf(address)
        .flatMap(({ key }) => this.lists.hide(key, { message: LIST_NO_LONGER_SHARED, now })),
    ]);
  }

  /** The list could not be read this time, so every copy stays as it is. */
  recordListFailure(address: string, failure: ListFailure): void {
    this.db.transaction(() => {
      for (const key of [address, ...this.privateLists.copiesOf(address).map(({ key }) => key)])
        this.lists.recordError(key, failure);
    });
  }

  /**
   * There is no list at `address` for everyone, and it is not known whether there is a private
   * one, whose copies stay as they are. Returns the feeds that everyone's copy had.
   */
  recordListNotOpen(address: string, failure: ListFailure): string[] {
    return this.db.transaction(() => {
      for (const { key } of this.privateLists.copiesOf(address))
        this.lists.recordError(key, failure);
      return this.lists.hide(address, failure);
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
