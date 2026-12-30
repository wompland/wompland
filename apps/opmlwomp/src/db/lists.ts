import type { Database, Row } from '@wompland/sqlite';
import type { FolderChoice, Url } from '@wompland/domain';

import { ConflictError, NotFoundError } from '../errors.ts';
import type { ListDraft } from '../list-draft.ts';
import type { OpmlFolder, OpmlInclude, OpmlList } from '../opml/opml-list.ts';
import { ownerId, type OwnerId } from '../owner.ts';
import type { Feed } from '../subscription.ts';

/** One person's OPML list, published under a slug of their own. */
export interface List extends ListDraft {
  id: string;
  owner: OwnerId;
  /** Whether its address answers only its owner and the womps it is shared with. */
  isPrivate: boolean;
  createdAt: Date;
  /** When the list or any feed in it last changed. */
  updatedAt: Date;
}

export interface ListSummary extends List {
  feedCount: number;
  includeCount: number;
}

/** A feed in a list. */
export interface ListedFeed extends Feed {
  id: string;
  /** The folder it is in, if any. */
  folderId?: string;
}

/** Another list that a list includes. */
export interface ListedInclude extends OpmlInclude {
  id: string;
}

/** A folder in a list, with the feeds in it. */
export interface ListedFolder extends OpmlFolder {
  id: string;
  subscriptions: ListedFeed[];
}

/** A list as it is published, with the ids of what is in it. */
export interface ListContents extends OpmlList {
  subscriptions: ListedFeed[];
  includes: ListedInclude[];
  folders: ListedFolder[];
}

/** What came of giving feeds or other lists to a list. */
export interface AddOutcome {
  /** How many feeds were new to it. */
  added: number;
  /** How many it already had in no folder, and now has in one. */
  filed: number;
  /** How many other lists it now includes that it did not. */
  included: number;
  /** Whether anything changed, which a description can do alone. */
  changed: boolean;
}

export const MAX_FEEDS = 5_000;
export const MAX_FOLDERS = 500;
/** RiverWomp reads this many of the lists that a list includes. */
export const MAX_INCLUDES = 50;

/** The list would hold more of something than it may. */
export class ListFullError extends Error {
  constructor(what: 'feeds' | 'folders' | 'included lists', limit: number) {
    super(`A list holds at most ${limit.toLocaleString('en-US')} ${what}.`);
  }
}

/** People's lists, with what is in them. Someone else's list is not found, so its id reveals nothing. */
export class ListRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  listFor(owner: OwnerId): ListSummary[] {
    return this.db
      .all(
        `SELECT lists.*, (SELECT count(*) FROM subscriptions WHERE list_id = lists.id) AS feed_count,
                (SELECT count(*) FROM includes WHERE list_id = lists.id) AS include_count
         FROM lists WHERE account = ? ORDER BY title COLLATE NOCASE, created_at`,
        owner,
      )
      .map((row) => ({
        ...toList(row),
        feedCount: row.feed_count as number,
        includeCount: row.include_count as number,
      }));
  }

  getOwned(owner: OwnerId, id: string): List {
    const row = this.db.get('SELECT * FROM lists WHERE id = ? AND account = ?', id, owner);
    if (!row) throw new NotFoundError('list', id);
    return toList(row);
  }

  /**
   * The person can have a public and a private list with one slug, after a version that does not
   * know private lists let them make the public one. The public one then has the address.
   */
  findBySlug(owner: OwnerId, slug: string): List | undefined {
    const row = this.db.get(
      'SELECT * FROM lists WHERE account = ? AND slug = ? ORDER BY private_owner IS NOT NULL',
      owner,
      slug,
    );
    return row && toList(row);
  }

  /** Returns the new list's id. */
  create(owner: OwnerId, { title, slug }: ListDraft, { isPrivate = false } = {}): string {
    this.assertSlugFree(owner, slug);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db.run(
      `INSERT INTO lists (id, owner, private_owner, slug, title, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      isPrivate ? crypto.randomUUID() : owner,
      isPrivate ? owner : null,
      slug,
      title,
      now,
      now,
    );
    return id;
  }

  update(list: List, { title, slug }: ListDraft): void {
    if (slug !== list.slug) this.assertSlugFree(list.owner, slug);
    this.db.run('UPDATE lists SET title = ?, slug = ? WHERE id = ?', title, slug, list.id);
    this.touch(list);
  }

  delete(list: List): void {
    this.db.run('DELETE FROM lists WHERE id = ?', list.id);
  }

  /** Changes nothing else about the list, whom it is shared with included. */
  setPrivate(list: List, isPrivate: boolean): void {
    this.assertSlugFree(list.owner, list.slug, list.id);
    this.db.run(
      'UPDATE lists SET owner = ?, private_owner = ? WHERE id = ?',
      isPrivate ? crypto.randomUUID() : list.owner,
      isPrivate ? list.owner : null,
      list.id,
    );
  }

  /** Lets the womp with this client id read the list while it is private. Says whether that is new. */
  share(list: List, clientId: string): boolean {
    const added = this.db.run(
      'INSERT INTO list_shares (list_id, client_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
      list.id,
      clientId,
    );
    return added > 0;
  }

  /** Says whether the list was shared with the womp. */
  stopSharing(list: List, clientId: string): boolean {
    const removed = this.db.run(
      'DELETE FROM list_shares WHERE list_id = ? AND client_id = ?',
      list.id,
      clientId,
    );
    return removed > 0;
  }

  isSharedWith(list: List, clientId: string): boolean {
    const row = this.db.get(
      'SELECT 1 FROM list_shares WHERE list_id = ? AND client_id = ?',
      list.id,
      clientId,
    );
    return row !== undefined;
  }

  /** Everything in the list by title, the order it is published in. */
  contentsOf(list: List): ListContents {
    const feeds = Map.groupBy(this.feedsOf(list), ({ folderId }) => folderId);
    const folders = this.db
      .all('SELECT * FROM folders WHERE list_id = ? ORDER BY title COLLATE NOCASE, title', list.id)
      .map((row): ListedFolder => {
        const id = row.id as string;
        return { id, title: row.title as string, subscriptions: feeds.get(id) ?? [] };
      });
    const includes = this.db
      .all('SELECT * FROM includes WHERE list_id = ? ORDER BY title COLLATE NOCASE, url', list.id)
      .map(toInclude);
    return { title: list.title, subscriptions: feeds.get(undefined) ?? [], includes, folders };
  }

  getFeed(list: List, id: string): ListedFeed {
    const row = this.db.get(
      'SELECT * FROM subscriptions WHERE id = ? AND list_id = ?',
      id,
      list.id,
    );
    if (!row) throw new NotFoundError('feed', id);
    return toFeed(row);
  }

  findFeed(list: List, feedUrl: Url): ListedFeed | undefined {
    const row = this.db.get(
      'SELECT * FROM subscriptions WHERE list_id = ? AND feed_url = ?',
      list.id,
      feedUrl,
    );
    return row && toFeed(row);
  }

  getFolder(list: List, id: string): ListedFolder {
    const folder = this.contentsOf(list).folders.find((one) => one.id === id);
    if (!folder) throw new NotFoundError('folder', id);
    return folder;
  }

  getInclude(list: List, id: string): ListedInclude {
    const row = this.db.get('SELECT * FROM includes WHERE id = ? AND list_id = ?', id, list.id);
    if (!row) throw new NotFoundError('include', id);
    return toInclude(row);
  }

  findInclude(list: List, url: Url): ListedInclude | undefined {
    const row = this.db.get('SELECT * FROM includes WHERE list_id = ? AND url = ?', list.id, url);
    return row && toInclude(row);
  }

  /**
   * Adds the feeds that the list lacks to the folder, if one is given, all or none. One
   * that the list has in no folder moves there, and one in another folder stays.
   */
  addFeeds(list: List, feeds: Feed[], folder?: FolderChoice): AddOutcome {
    return this.fill(list, () => {
      if (folder !== undefined && !('id' in folder)) {
        return this.importFolders(list, [{ title: folder.title, subscriptions: feeds }]);
      }
      const folderId = this.folderIdFor(list, folder);
      return feeds.map((feed) => this.addFeed(list, feed, folderId));
    });
  }

  /** Includes the other list, unless the list already does. */
  include(list: List, other: OpmlInclude): AddOutcome {
    return this.fill(list, () => [this.addInclude(list, other)]);
  }

  /**
   * Adds what the list lacks of an OPML document, all or none. What the person already
   * arranged stays: a feed keeps its title and its folder, and gains only what it had not.
   */
  importOpml(list: List, { subscriptions, includes, folders }: OpmlList): AddOutcome {
    return this.fill(list, () => [
      ...subscriptions.map((feed) => this.addFeed(list, feed)),
      ...includes.map((include) => this.addInclude(list, include)),
      ...this.importFolders(list, folders),
    ]);
  }

  /** Without a folder, the feed is then in none. */
  updateFeed(
    list: List,
    feed: ListedFeed,
    { title, folder }: { title: string; folder?: FolderChoice | undefined },
  ): boolean {
    return this.change(list, () => {
      const folderId = this.folderIdFor(list, folder);
      this.db.run(
        `UPDATE subscriptions SET title = ?, folder_id = ?
         WHERE id = ? AND (title <> ? OR folder_id IS NOT ?)`,
        title,
        folderId,
        feed.id,
        title,
        folderId,
      );
    });
  }

  /**
   * Gives the feed its new address, and leaves the rest of it as it is. When the list
   * already has a feed there, that one stays, and gains the folder it lacks.
   */
  updateFeedUrl(list: List, feed: ListedFeed, feedUrl: Url): boolean {
    return this.change(list, () => {
      const updated = this.db.run(
        'UPDATE OR IGNORE subscriptions SET feed_url = ? WHERE id = ?',
        feedUrl,
        feed.id,
      );
      if (updated === 0) {
        this.db.run('DELETE FROM subscriptions WHERE id = ?', feed.id);
        this.addFeed(list, { ...feed, feedUrl }, feed.folderId);
      }
    });
  }

  removeFeed(list: List, id: string): boolean {
    return this.change(list, () =>
      this.db.run('DELETE FROM subscriptions WHERE id = ? AND list_id = ?', id, list.id),
    );
  }

  renameInclude(list: List, include: ListedInclude, title: string): boolean {
    return this.change(list, () =>
      this.db.run(
        'UPDATE includes SET title = ? WHERE id = ? AND title <> ?',
        title,
        include.id,
        title,
      ),
    );
  }

  removeInclude(list: List, id: string): boolean {
    return this.change(list, () =>
      this.db.run('DELETE FROM includes WHERE id = ? AND list_id = ?', id, list.id),
    );
  }

  createFolder(list: List, title: string): void {
    this.assertFolderTitleFree(list, title);
    this.change(list, () => this.insertFolder(list, title));
  }

  renameFolder(list: List, folder: ListedFolder, title: string): boolean {
    if (title === folder.title) return false;
    this.assertFolderTitleFree(list, title);
    return this.change(list, () =>
      this.db.run('UPDATE folders SET title = ? WHERE id = ?', title, folder.id),
    );
  }

  /** The feeds in the folder stay in the list. */
  deleteFolder(list: List, id: string): boolean {
    return this.change(list, () =>
      this.db.run('DELETE FROM folders WHERE id = ? AND list_id = ?', id, list.id),
    );
  }

  private feedsOf(list: List): ListedFeed[] {
    return this.db
      .all(
        'SELECT * FROM subscriptions WHERE list_id = ? ORDER BY title COLLATE NOCASE, feed_url',
        list.id,
      )
      .map(toFeed);
  }

  /** Runs `work` on what is in the list, all or none of it, and says whether that changed anything. */
  private change(list: List, work: () => unknown): boolean {
    return this.db.transaction(() => {
      const changesBefore = this.db.totalChanges();
      work();
      this.assertNotOverfull(list);
      const changed = this.db.totalChanges() > changesBefore;
      if (changed) this.touch(list);
      return changed;
    });
  }

  /** Runs `work`, which adds feeds or includes lists. */
  private fill(list: List, work: () => ItemOutcome[]): AddOutcome {
    let outcomes: ItemOutcome[] = [];
    const changed = this.change(list, () => (outcomes = work()));
    const count = (wanted: ItemOutcome) => outcomes.filter((one) => one === wanted).length;
    return { added: count('added'), filed: count('filed'), included: count('included'), changed };
  }

  /** Adds a feed, or gives the one the list has the folder and the description it lacks. */
  private addFeed(list: List, feed: Feed, folderId: string | null = null): ItemOutcome {
    const { title, feedUrl, siteUrl, description = null } = feed;
    const added = this.db.run(
      `INSERT INTO subscriptions (id, list_id, folder_id, feed_url, title, site_url, description)
       VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (list_id, feed_url) DO NOTHING`,
      crypto.randomUUID(),
      list.id,
      folderId,
      feedUrl,
      title,
      siteUrl ?? null,
      description,
    );
    if (added > 0) return 'added';
    const filled = (column: 'folder_id' | 'description', value: string | null) =>
      value !== null &&
      this.db.run(
        `UPDATE subscriptions SET ${column} = ? WHERE list_id = ? AND feed_url = ? AND ${column} IS NULL`,
        value,
        list.id,
        feedUrl,
      ) > 0;
    filled('description', description);
    return filled('folder_id', folderId) ? 'filed' : 'kept';
  }

  private addInclude(list: List, { title, url }: OpmlInclude): ItemOutcome {
    const included = this.db.run(
      `INSERT INTO includes (id, list_id, url, title) VALUES (?, ?, ?, ?)
       ON CONFLICT (list_id, url) DO NOTHING`,
      crypto.randomUUID(),
      list.id,
      url,
      title,
    );
    return included > 0 ? 'included' : 'kept';
  }

  private importFolders(list: List, folders: OpmlFolder[]): ItemOutcome[] {
    const filed = new Set(
      this.feedsOf(list).flatMap(({ feedUrl, folderId }) => (folderId ? feedUrl : [])),
    );
    return folders.flatMap(({ title, subscriptions }) => {
      // Otherwise importing a file again would bring back, empty, a folder the person renamed.
      const needed = subscriptions.some(({ feedUrl }) => !filed.has(feedUrl));
      const folderId = needed
        ? (this.folderIdOf(list, title) ?? this.insertFolder(list, title))
        : undefined;
      return subscriptions.map((feed) => this.addFeed(list, feed, folderId));
    });
  }

  /** The id of the folder a person chose, which this makes when they chose a title that is new. */
  private folderIdFor(list: List, choice: FolderChoice | undefined): string | null {
    if (choice === undefined) return null;
    if ('id' in choice) return this.getFolder(list, choice.id).id;
    return this.folderIdOf(list, choice.title) ?? this.insertFolder(list, choice.title);
  }

  private folderIdOf(list: List, title: string): string | undefined {
    const row = this.db.get(
      'SELECT id FROM folders WHERE list_id = ? AND title = ?',
      list.id,
      title,
    );
    return row?.id as string | undefined;
  }

  /** Returns the new folder's id. */
  private insertFolder(list: List, title: string): string {
    const id = crypto.randomUUID();
    this.db.run('INSERT INTO folders (id, list_id, title) VALUES (?, ?, ?)', id, list.id, title);
    return id;
  }

  private assertNotOverfull(list: List): void {
    const row = this.db.get(
      `SELECT (SELECT count(*) FROM subscriptions WHERE list_id = lists.id) AS feeds,
              (SELECT count(*) FROM folders WHERE list_id = lists.id) AS folders,
              (SELECT count(*) FROM includes WHERE list_id = lists.id) AS includes
       FROM lists WHERE id = ?`,
      list.id,
    );
    if (Number(row?.feeds) > MAX_FEEDS) throw new ListFullError('feeds', MAX_FEEDS);
    if (Number(row?.folders) > MAX_FOLDERS) throw new ListFullError('folders', MAX_FOLDERS);
    if (Number(row?.includes) > MAX_INCLUDES) {
      throw new ListFullError('included lists', MAX_INCLUDES);
    }
  }

  private touch(list: List): void {
    this.db.run('UPDATE lists SET updated_at = ? WHERE id = ?', new Date().toISOString(), list.id);
  }

  /** `exceptId` is the list that has the slug already. */
  private assertSlugFree(owner: OwnerId, slug: string, exceptId = ''): void {
    const taken = this.db.get(
      'SELECT 1 FROM lists WHERE account = ? AND slug = ? AND id <> ?',
      owner,
      slug,
      exceptId,
    );
    if (taken) {
      throw new ConflictError(`You already have a list with the slug "${slug}".`);
    }
  }

  private assertFolderTitleFree(list: List, title: string): void {
    if (this.folderIdOf(list, title) !== undefined) {
      throw new ConflictError(`This list already has a folder called “${title}”.`);
    }
  }
}

/** What came of one feed or included list. */
type ItemOutcome = 'added' | 'filed' | 'included' | 'kept';

function toList(row: Row): List {
  return {
    id: row.id as string,
    owner: ownerId(row.account as string),
    isPrivate: row.private_owner !== null,
    slug: row.slug as string,
    title: row.title as string,
    createdAt: new Date(row.created_at as string),
    updatedAt: new Date(row.updated_at as string),
  };
}

function toFeed(row: Row): ListedFeed {
  const siteUrl = row.site_url as Url | null;
  const description = row.description as string | null;
  const folderId = row.folder_id as string | null;
  return {
    id: row.id as string,
    title: row.title as string,
    feedUrl: row.feed_url as Url,
    ...(siteUrl !== null && { siteUrl }),
    ...(description !== null && { description }),
    ...(folderId !== null && { folderId }),
  };
}

function toInclude(row: Row): ListedInclude {
  return { id: row.id as string, title: row.title as string, url: row.url as Url };
}
