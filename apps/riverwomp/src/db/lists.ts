import type { Database, Row } from '@wompland/sqlite';

import type { IsoDate, ListFolder, ListMember, OpmlEntry } from '../types.ts';
import { nullableString } from './database.ts';
import type { FeedAliasRepository } from './feed-aliases.ts';
import type { PrivateListRepository } from './private-lists.ts';
import { storedError } from '../parse/limits.ts';
import { ANYONE, type VisibilityRepository } from './visibility.ts';

export interface ListRow {
  /** The list's address, or the key of a private list's copy. */
  opmlUrl: string;
  head: Record<string, string>;
  /** The list's own outlines from its last full fetch; null before the first one. */
  entries: OpmlEntry[] | null;
  etag: string | null;
  lastModified: string | null;
  whenChecked: IsoDate | null;
  whenFetched: IsoDate | null;
  errorString: string | null;
}

export interface FetchedList {
  head: Record<string, string>;
  /** The list's members: its feeds and those of its includes. */
  outlines: ListMember[];
  /** The list's own outlines, includes unexpanded. */
  entries?: OpmlEntry[];
  etag?: string;
  lastModified?: string;
}

/** How a write changed a list's members, by feed URL. */
export interface MemberChange {
  joined: string[];
  left: string[];
  /** Feeds no list had named before. */
  created: number;
}

export interface FolderSummary {
  title: string;
  feedCount: number;
}

const UNCHANGED: MemberChange = { joined: [], left: [], created: 0 };

export class ListRepository {
  private readonly db: Database;
  private readonly aliases: FeedAliasRepository;
  private readonly visibility: VisibilityRepository;
  private readonly privateLists: PrivateListRepository;

  constructor(
    db: Database,
    known: {
      aliases: FeedAliasRepository;
      visibility: VisibilityRepository;
      privateLists: PrivateListRepository;
    },
  ) {
    this.db = db;
    this.aliases = known.aliases;
    this.visibility = known.visibility;
    this.privateLists = known.privateLists;
  }

  /**
   * Makes the lists table match the lists that rivers name, and the private copies they
   * show. Only a list that is new becomes due. A dropped list loses its feed links, and its
   * feeds count as listed until `now`, so their retention starts here.
   */
  sync(opmlUrls: string[], now: IsoDate): void {
    this.db.transaction(() => {
      const keep = new Set([...opmlUrls, ...this.privateLists.keysInUse()]);
      for (const opmlUrl of this.urls()) {
        if (!keep.has(opmlUrl)) this.delete(opmlUrl, now);
      }
      for (const url of opmlUrls)
        this.db.run(
          'INSERT OR IGNORE INTO lists (opml_url, next_check_at) VALUES (?, ?)',
          url,
          now,
        );
    });
  }

  delete(opmlUrl: string, now: IsoDate): void {
    this.stampMembersListed(opmlUrl, now);
    this.db.run('DELETE FROM lists WHERE opml_url = ?', opmlUrl);
  }

  /** The addresses to check. A private list is read when its address is. */
  due(now: IsoDate): string[] {
    return this.db
      .all(
        `SELECT opml_url FROM lists WHERE next_check_at <= ?
           AND opml_url NOT IN (SELECT list_key FROM private_lists)
         ORDER BY opml_url`,
        now,
      )
      .map((r) => r.opml_url as string);
  }

  scheduleCheck(opmlUrl: string, at: IsoDate): void {
    this.db.run('UPDATE lists SET next_check_at = ? WHERE opml_url = ?', at, opmlUrl);
  }

  /** Moves the next check to `at` if that is sooner. */
  checkSoon(opmlUrl: string, at: IsoDate): void {
    this.db.run(
      'UPDATE lists SET next_check_at = min(next_check_at, ?) WHERE opml_url = ?',
      at,
      opmlUrl,
    );
  }

  /** Moves the next check to `at` if that is later. */
  checkNoSoonerThan(opmlUrl: string, at: IsoDate): void {
    this.db.run(
      'UPDATE lists SET next_check_at = max(next_check_at, ?) WHERE opml_url = ?',
      at,
      opmlUrl,
    );
  }

  get(opmlUrl: string): ListRow | undefined {
    const row = this.db.get('SELECT * FROM lists WHERE opml_url = ?', opmlUrl);
    return row && toListRow(row);
  }

  urls(): string[] {
    return this.db
      .all('SELECT opml_url FROM lists ORDER BY opml_url')
      .map((r) => r.opml_url as string);
  }

  feedUrls(opmlUrl: string): string[] {
    return this.db
      .all('SELECT feed_url FROM list_feeds WHERE opml_url = ? ORDER BY position', opmlUrl)
      .map((r) => r.feed_url as string);
  }

  recordNotModified(opmlUrl: string, now: IsoDate): void {
    this.db.run(
      `UPDATE lists SET when_checked = ?, error_string = NULL, ct_consecutive_errors = 0,
         failing_since = NULL
       WHERE opml_url = ?`,
      now,
      opmlUrl,
    );
  }

  recordError(opmlUrl: string, error: { message: string; now: IsoDate }): void {
    this.db.run(
      `UPDATE lists SET when_checked = ?, error_string = ?,
         failing_since = iif(ct_consecutive_errors = 0, ?, failing_since),
         ct_consecutive_errors = ct_consecutive_errors + 1
       WHERE opml_url = ?`,
      error.now,
      storedError(error.message),
      error.now,
      opmlUrl,
    );
  }

  /**
   * Takes everything read from a list away, because it is not there for its readers any more.
   * Its feeds and their posts stay for the retention period, so they are back at once when the
   * list is. A private list's owner still sees its title, to know which one it was. Returns the
   * feeds that it had.
   */
  hide(opmlUrl: string, error: { message: string; now: IsoDate }): string[] {
    return this.db.transaction(() => {
      const left = this.feedUrls(opmlUrl);
      this.stampMembersListed(opmlUrl, error.now);
      this.db.run('DELETE FROM list_feeds WHERE opml_url = ?', opmlUrl);
      this.db.run('DELETE FROM list_includes WHERE opml_url = ?', opmlUrl);
      this.db.run(
        `UPDATE lists SET entries_json = NULL, etag = NULL,
           last_modified = NULL, when_fetched = NULL, head_json = CASE
             WHEN opml_url IN (SELECT list_key FROM private_lists) THEN head_json ELSE '{}' END
         WHERE opml_url = ?`,
        opmlUrl,
      );
      this.recordError(opmlUrl, error);
      return left;
    });
  }

  /**
   * Stores a freshly fetched OPML and its members. Every listed feed gets a row with
   * `whenCreated` at once, so the blogroll shows it before the first fetch.
   */
  recordFetched(opmlUrl: string, list: FetchedList, now: IsoDate): MemberChange {
    return this.db.transaction(() => {
      this.saveHead(opmlUrl, list, now);
      return this.updateMembers(opmlUrl, list.outlines, now);
    });
  }

  /** The list's folders, in document order. A folder without feeds is not among them. */
  folders(opmlUrl: string): FolderSummary[] {
    return this.db
      .all(
        `SELECT folder.value ->> '$.title' AS folder_title, count(*) AS feed_count
         FROM list_feeds lf, json_each(lf.folders_json) folder
         WHERE lf.opml_url = ?
         GROUP BY folder_title ORDER BY min(folder.value ->> '$.position')`,
        opmlUrl,
      )
      .map((r) => ({ title: r.folder_title as string, feedCount: r.feed_count as number }));
  }

  /** The list's members as the blogroll shows them, in order. */
  members(opmlUrl: string): ListMember[] {
    return this.db
      .all(
        `SELECT feed_url, title, html_url, description, folders_json FROM list_feeds
         WHERE opml_url = ? ORDER BY position`,
        opmlUrl,
      )
      .map(toMember);
  }

  /**
   * Replaces the list's members, unless the `named` outlines are its members. A feed that
   * moved is kept under its new URL, once, however many of its URLs the list names.
   */
  updateMembers(opmlUrl: string, named: ListMember[], now: IsoDate): MemberChange {
    if (this.isPublic(opmlUrl)) this.aliases.publish(named.map((outline) => outline.xmlUrl));
    const outlines = this.canonicalOutlines(named);
    const before = this.members(opmlUrl);
    if (sameMembers(before, outlines)) return UNCHANGED;
    const created = this.writeMembers(opmlUrl, outlines, now);
    const urls = (list: ListMember[]) => new Set(list.map((o) => o.xmlUrl));
    const [was, is] = [urls(before), urls(outlines)];
    return {
      joined: [...is].filter((url) => !was.has(url)),
      left: [...was].filter((url) => !is.has(url)),
      created,
    };
  }

  /**
   * The first outline for each feed, under the URL the feed is kept under, in the
   * folders of all its outlines.
   */
  private canonicalOutlines(named: ListMember[]): ListMember[] {
    const feeds = new Map<string, ListMember>();
    for (const outline of named) {
      const xmlUrl = this.aliases.canonical(outline.xmlUrl);
      const first = feeds.get(xmlUrl);
      feeds.set(
        xmlUrl,
        first ? { ...first, folders: mergedFolders(first, outline) } : { ...outline, xmlUrl },
      );
    }
    return [...feeds.values()];
  }

  private writeMembers(opmlUrl: string, outlines: ListMember[], now: IsoDate): number {
    this.stampMembersListed(opmlUrl, now);
    // The rows of the feeds that stay are kept, with the change that put each on the list.
    this.db.run(
      `DELETE FROM list_feeds WHERE opml_url = ?
       AND feed_url NOT IN (SELECT value FROM json_each(?))`,
      opmlUrl,
      JSON.stringify(outlines.map(({ xmlUrl }) => xmlUrl)),
    );
    const isPublic = this.isPublic(opmlUrl);
    let created = 0;
    outlines.forEach((outline, position) => {
      if (this.ensureFeed(isPublic ? outline : { xmlUrl: outline.xmlUrl, title: '' }, now))
        created++;
      this.linkFeed(opmlUrl, outline, position);
    });
    return created;
  }

  /**
   * Feeds this list names count as listed until `now`. Called just before the list's
   * links are replaced or dropped, so a feed's retention starts when it actually left,
   * however long the list answered 304 before that.
   */
  private stampMembersListed(opmlUrl: string, now: IsoDate): void {
    this.db.run(
      `UPDATE feeds SET when_last_listed = ?
       WHERE feed_url IN (SELECT feed_url FROM list_feeds WHERE opml_url = ?)`,
      now,
      opmlUrl,
    );
  }

  private saveHead(opmlUrl: string, list: FetchedList, now: IsoDate): void {
    this.db.run(
      `UPDATE lists SET head_json = ?, entries_json = ?, etag = ?, last_modified = ?,
         when_checked = ?, when_fetched = ?, error_string = NULL, ct_consecutive_errors = 0,
         failing_since = NULL
       WHERE opml_url = ?`,
      JSON.stringify(list.head),
      list.entries ? JSON.stringify(list.entries) : null,
      list.etag ?? null,
      list.lastModified ?? null,
      now,
      now,
      opmlUrl,
    );
  }

  private isPublic(opmlUrl: string): boolean {
    return this.visibility.maySeeList(opmlUrl, ANYONE);
  }

  /**
   * Returns true when the feed was not tracked before. The row is everyone's, so what only a
   * private list says about the feed stays out of it.
   */
  private ensureFeed(outline: ListMember, now: IsoDate): boolean {
    const inserted = this.db.run(
      `INSERT OR IGNORE INTO feeds
         (feed_url, title, html_url, description, when_created, when_last_listed, next_check_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      outline.xmlUrl,
      outline.title,
      outline.htmlUrl ?? '',
      outline.description ?? '',
      now,
      now,
      now,
    );
    return inserted > 0;
  }

  private linkFeed(opmlUrl: string, outline: ListMember, position: number): void {
    this.db.run(
      `INSERT INTO list_feeds (opml_url, feed_url, position, title, html_url, description, folders_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (opml_url, feed_url) DO UPDATE SET position = excluded.position,
         title = excluded.title, html_url = excluded.html_url,
         description = excluded.description, folders_json = excluded.folders_json`,
      opmlUrl,
      outline.xmlUrl,
      position,
      outline.title,
      outline.htmlUrl ?? null,
      outline.description ?? null,
      JSON.stringify(outline.folders ?? []),
    );
  }
}

function mergedFolders(a: ListMember, b: ListMember): ListFolder[] {
  const both = [...(a.folders ?? []), ...(b.folders ?? [])];
  return [...new Map(both.map((folder) => [folder.title, folder])).values()];
}

function sameMembers(a: ListMember[], b: ListMember[]): boolean {
  const key = (o: ListMember) => [o.xmlUrl, o.title, o.htmlUrl, o.description, o.folders ?? []];
  return JSON.stringify(a.map(key)) === JSON.stringify(b.map(key));
}

function toMember(r: Row): ListMember {
  const member: ListMember = {
    xmlUrl: r.feed_url as string,
    title: r.title as string,
    folders: JSON.parse(r.folders_json as string) as ListFolder[],
  };
  const htmlUrl = nullableString(r.html_url);
  const description = nullableString(r.description);
  if (htmlUrl !== null) member.htmlUrl = htmlUrl;
  if (description !== null) member.description = description;
  return member;
}

function toListRow(r: Row): ListRow {
  const entries = nullableString(r.entries_json);
  return {
    opmlUrl: r.opml_url as string,
    head: JSON.parse(r.head_json as string) as Record<string, string>,
    entries: entries === null ? null : (JSON.parse(entries) as OpmlEntry[]),
    etag: nullableString(r.etag),
    lastModified: nullableString(r.last_modified),
    whenChecked: nullableString(r.when_checked),
    whenFetched: nullableString(r.when_fetched),
    errorString: nullableString(r.error_string),
  };
}
