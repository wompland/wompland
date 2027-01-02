import type { Database } from '@wompland/sqlite';

import { TagProblem } from '../errors.ts';
import { cleanTags, PIN_LIMITS } from '../pin.ts';
import { allOf, inScope, type Condition, type PinScope } from './scope.ts';
import { containing, searchWords } from './search.ts';

export interface TagCount {
  tag: string;
  pins: number;
}

/** A change of tags that can be made. */
export interface TagMerge {
  sources: string[];
  target: string;
  /** How many pins it changes. */
  pins: number;
}

/** The tags on people's pins. They are there as long as a pin has them. */
export class TagRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** Every tag in scope by name, with how many pins have it. */
  counts(scope: PinScope, { unreadOnly = false } = {}): TagCount[] {
    return this.countsWhere(
      allOf([inScope(scope), ...(unreadOnly ? [{ sql: 'read_later = 1', params: [] }] : [])]),
    );
  }

  /** The tags that have any word of a search, or all of them in one, as "web dev" does "webdev". */
  matching(scope: PinScope, search: string): string[] {
    const words = searchWords(search);
    if (words.length === 0) return [];
    const patterns = [...words, words.join('')].map(containing);
    const isMatch = {
      sql: patterns.map(() => String.raw`fold(tag) LIKE ? ESCAPE '\'`).join(' OR '),
      params: patterns,
    };
    return this.countsWhere(allOf([inScope(scope), isMatch])).map(({ tag }) => tag);
  }

  /**
   * Gives the pins in scope that have any of `sources` the tag `target` in their place. A target
   * that no pin has yet makes this a new name for the sources.
   */
  merge(scope: PinScope, sources: string[], target: string): void {
    const merge = this.planMerge(scope, sources, target);
    this.db.transaction(() => {
      const { sql, params } = tagged(scope, merge.sources);
      this.db.run(
        `INSERT OR IGNORE INTO pin_tags (pin_id, tag) SELECT pin_id, ? FROM pin_tags WHERE ${sql}`,
        merge.target,
        ...params,
      );
      this.db.run(`DELETE FROM pin_tags WHERE ${sql}`, ...params);
    });
  }

  /** What `merge` would do. Throws a `TagProblem` when it cannot be done. */
  planMerge(scope: PinScope, sources: string[], target: string): TagMerge {
    const from = cleanTags(sources);
    const [into, ...others] = cleanTags([target]);
    if (from.length === 0) throw new TagProblem('sources', 'Name at least one tag to merge.');
    if (into === undefined || others.length > 0) {
      throw new TagProblem('target', 'Name the tag to merge into.');
    }
    if (into.length > PIN_LIMITS.tag || into.includes(',')) {
      throw new TagProblem(
        'target',
        `A tag can have at most ${PIN_LIMITS.tag} characters, and no commas.`,
      );
    }
    if (from.includes(into)) {
      throw new TagProblem('target', `The tag “${into}” cannot be merged into itself.`);
    }
    this.requireTags(scope, from);
    return { sources: from, target: into, pins: this.countPinsWith(scope, from) };
  }

  /** Takes a tag off every pin in scope. */
  delete(scope: PinScope, tag: string): void {
    const tags = cleanTags([tag]);
    this.requireTags(scope, tags);
    const { sql, params } = tagged(scope, tags);
    this.db.run(`DELETE FROM pin_tags WHERE ${sql}`, ...params);
  }

  private countPinsWith(scope: PinScope, tags: string[]): number {
    const { sql, params } = tagged(scope, tags);
    const row = this.db.get(
      `SELECT count(DISTINCT pin_id) AS n FROM pin_tags WHERE ${sql}`,
      ...params,
    );
    return Number(row?.n);
  }

  private requireTags(scope: PinScope, tags: string[]): void {
    const known = new Set(this.counts(scope).map(({ tag }) => tag));
    const unknown = tags.filter((tag) => !known.has(tag));
    if (unknown.length > 0) {
      throw new TagProblem(
        'sources',
        `No pin has the tag ${unknown.map((tag) => `“${tag}”`).join(' or ')}.`,
      );
    }
  }

  private countsWhere({ sql, params }: Condition): TagCount[] {
    return this.db
      .all(
        `SELECT tag, count(*) AS pins FROM pin_tags JOIN pins ON pins.id = pin_id
         WHERE ${sql} GROUP BY tag ORDER BY tag`,
        ...params,
      )
      .map(({ tag, pins }) => ({ tag: tag as string, pins: Number(pins) }));
  }
}

/** The rows of `pin_tags` that put any of `tags` on a pin in scope. */
function tagged(scope: PinScope, tags: string[]): Condition {
  const { sql, params } = inScope(scope);
  return {
    sql: `tag IN (SELECT value FROM json_each(?)) AND pin_id IN (SELECT id FROM pins WHERE ${sql})`,
    params: [JSON.stringify(tags), ...params],
  };
}
