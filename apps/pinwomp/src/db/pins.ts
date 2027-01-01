import { randomUUID } from 'node:crypto';
import type { Url } from '@wompland/domain';
import type { Database, Row } from '@wompland/sqlite';

import { AlreadyPinnedError, NoSuchPinError } from '../errors.ts';
import type { OwnerId } from '../owner.ts';
import type { PinFilter, Sort } from '../pin-query.ts';
import type { Pin, PinDraft } from '../pin.ts';
import { allOf, inScope, type Condition, type PinScope } from './scope.ts';
import { containing, searchWords } from './search.ts';

export const PAGE_SIZE = 25;

export interface PageRequest extends PinFilter {
  sort: Sort;
  page: number;
  pageSize?: number | undefined;
}

export interface PinPage {
  pins: Pin[];
  /** How many pins there are on all pages. */
  total: number;
  /** The last one, when the page that was asked for is past it. */
  page: number;
  pageCount: number;
}

const ORDER: Record<Sort, string> = {
  newest: 'created_at DESC, rowid DESC',
  oldest: 'created_at, rowid',
  'a-z': 'fold(title), rowid',
  'z-a': 'fold(title) DESC, rowid DESC',
};

const SELECT_PINS = `
  SELECT *, (SELECT json_group_array(tag ORDER BY tag) FROM pin_tags WHERE pin_id = pins.id) AS tags
  FROM pins`;

const HAS_TAG = 'EXISTS (SELECT 1 FROM pin_tags WHERE pin_id = pins.id';

export class PinRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** Throws an `AlreadyPinnedError` when the person has a pin of the address. */
  create(owner: OwnerId, draft: PinDraft, createdAt = new Date()): Pin {
    this.refuseSecondPin(owner, draft.url);
    const id = randomUUID();
    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO pins (id, owner, url, title, description, read_later, private, created_at,
           updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        owner,
        ...valuesOf(draft),
        createdAt.toISOString(),
        new Date().toISOString(),
      );
      this.addTags(id, draft.tags);
    });
    return this.get({ owner }, id);
  }

  update(scope: PinScope, id: string, draft: PinDraft): Pin {
    this.get(scope, id);
    this.refuseSecondPin(scope.owner, draft.url, id);
    this.db.transaction(() => {
      this.db.run(
        `UPDATE pins SET url = ?, title = ?, description = ?, read_later = ?, private = ?,
           updated_at = ? WHERE id = ?`,
        ...valuesOf(draft),
        new Date().toISOString(),
        id,
      );
      this.db.run('DELETE FROM pin_tags WHERE pin_id = ?', id);
      this.addTags(id, draft.tags);
    });
    return this.get({ owner: scope.owner }, id);
  }

  delete(scope: PinScope, id: string): void {
    this.db.run('DELETE FROM pins WHERE id = ?', this.get(scope, id).id);
  }

  /** Gives a pin an earlier date, such as that of the same page in an import. */
  backdate({ id }: Pin, createdAt: Date): void {
    this.db.run('UPDATE pins SET created_at = ? WHERE id = ?', createdAt.toISOString(), id);
  }

  get(scope: PinScope, id: string): Pin {
    const { sql, params } = allOf([inScope(scope), { sql: 'id = ?', params: [id] }]);
    const row = this.db.get(`${SELECT_PINS} WHERE ${sql}`, ...params);
    if (row === undefined) throw new NoSuchPinError(id);
    return pinOf(row);
  }

  findByUrl(owner: OwnerId, url: Url): Pin | undefined {
    const row = this.db.get(`${SELECT_PINS} WHERE owner = ? AND url = ?`, owner, url);
    return row && pinOf(row);
  }

  /** Every pin in scope, the newest first. */
  all(scope: PinScope): Pin[] {
    const { sql, params } = inScope(scope);
    return this.db
      .all(`${SELECT_PINS} WHERE ${sql} ORDER BY ${ORDER.newest}`, ...params)
      .map(pinOf);
  }

  count(scope: PinScope, filter: PinFilter = {}): number {
    const { sql, params } = matching(scope, filter);
    return Number(this.db.get(`SELECT count(*) AS n FROM pins WHERE ${sql}`, ...params)?.n);
  }

  page(scope: PinScope, { sort, pageSize = PAGE_SIZE, ...request }: PageRequest): PinPage {
    const total = this.count(scope, request);
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(request.page, pageCount);
    const { sql, params } = matching(scope, request);
    const rows = this.db.all(
      `${SELECT_PINS} WHERE ${sql} ORDER BY ${ORDER[sort]} LIMIT ? OFFSET ?`,
      ...params,
      pageSize,
      (page - 1) * pageSize,
    );
    return { pins: rows.map(pinOf), total, page, pageCount };
  }

  private refuseSecondPin(owner: OwnerId, url: Url, ownId?: string): void {
    const existing = this.findByUrl(owner, url);
    if (existing !== undefined && existing.id !== ownId) throw new AlreadyPinnedError(existing);
  }

  private addTags(id: string, tags: string[]): void {
    for (const tag of tags)
      this.db.run('INSERT INTO pin_tags (pin_id, tag) VALUES (?, ?)', id, tag);
  }
}

function matching(scope: PinScope, { search, tag, untagged, show }: PinFilter): Condition {
  const conditions = [inScope(scope)];
  if (tag !== undefined) conditions.push({ sql: `${HAS_TAG} AND tag = ?)`, params: [tag] });
  if (untagged) conditions.push({ sql: `NOT ${HAS_TAG})`, params: [] });
  if (show === 'unread') conditions.push({ sql: 'read_later = 1', params: [] });
  if (show === 'read') conditions.push({ sql: 'read_later = 0', params: [] });
  conditions.push(...searchWords(search ?? '').map(mentioning));
  return allOf(conditions);
}

function mentioning(word: string): Condition {
  const isIn = (column: string) => String.raw`fold(${column}) LIKE ? ESCAPE '\'`;
  const inTag = `${HAS_TAG} AND ${isIn('tag')})`;
  const places = [isIn('url'), isIn('title'), isIn('description'), inTag];
  return { sql: places.join(' OR '), params: places.map(() => containing(word)) };
}

const valuesOf = ({ url, title, description, readLater, isPrivate }: PinDraft) =>
  [url, title, description, Number(readLater), Number(isPrivate)] as const;

function pinOf(row: Row): Pin {
  return {
    id: row.id as string,
    url: row.url as Url,
    title: row.title as string,
    description: row.description as string,
    tags: JSON.parse(row.tags as string) as string[],
    readLater: row.read_later === 1,
    isPrivate: row.private === 1,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}
