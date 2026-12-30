import type { Database, Row } from '@wompland/sqlite';
import type { RiverFeeds } from '@wompland/domain';

import { listContentsSchema, type ListContents, type ListsProblem } from '../opml-lists.ts';
import type { PersonId } from '../person.ts';
import { riverFeedsSchema, type RiverProblem } from '../rivers.ts';

/** The list a person reads, and the river that reads its feeds. */
export interface Link {
  person: PersonId;
  listId: string;
  riverId: string;
}

interface Failure<Problem> {
  problem: Problem;
  since: Date;
}

/** How a person's posts are kept up to date. */
export interface SyncState {
  triedAt: Date | undefined;
  /** When ReaderWomp last had everything that RiverWomp offers. */
  finishedAt: Date | undefined;
  /** Set while the last try failed. */
  opmlWomp: Failure<ListsProblem> | undefined;
  riverWomp: Failure<RiverProblem> | undefined;
}

/** Where reading a river's posts goes on. */
export interface Progress {
  cursor: string | undefined;
  /** Counts the times reading started from the beginning. */
  pass: number;
  /** Whether this pass started from the beginning and has not reached the end yet. */
  isWholePass: boolean;
}

/** How far each person's sync is, and the last good answers of OpmlWomp and RiverWomp. */
export class SyncRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  state(person: PersonId): SyncState {
    const row = this.db.get(
      `SELECT tried_at, finished_at, list_problem, list_failing_since, river_problem,
         river_failing_since FROM syncs WHERE person = ?`,
      person,
    );
    return {
      triedAt: dateOf(row?.tried_at),
      finishedAt: dateOf(row?.finished_at),
      opmlWomp: failureOf<ListsProblem>(row?.list_problem, row?.list_failing_since),
      riverWomp: failureOf<RiverProblem>(row?.river_problem, row?.river_failing_since),
    };
  }

  /** Whether the last sync was for this list and river. */
  hasBegun({ person, listId, riverId }: Link): boolean {
    const sql = 'SELECT 1 FROM syncs WHERE person = ? AND list_id = ? AND river_id = ?';
    return this.db.get(sql, person, listId, riverId) !== undefined;
  }

  /** For another list or river than last time, everything known about that one goes. */
  begin({ person, listId, riverId }: Link): void {
    this.db.transaction(() => {
      const isFirst =
        this.db.run(
          `INSERT INTO syncs (person, list_id, river_id, pass, is_whole_pass)
           VALUES (?, ?, ?, 1, 1) ON CONFLICT (person) DO NOTHING`,
          person,
          listId,
          riverId,
        ) > 0;
      if (!isFirst && !this.hasBegun({ person, listId, riverId })) {
        this.changeLink({ person, listId, riverId });
      }
    });
  }

  noteTry(person: PersonId, now: Date): void {
    this.db.run('UPDATE syncs SET tried_at = ? WHERE person = ?', now.getTime(), person);
  }

  list(person: PersonId): ListContents | undefined {
    const json = this.jsonOf(person, 'list_json');
    return json === undefined ? undefined : listContentsSchema.parse(JSON.parse(json));
  }

  /** Does nothing with an answer that is older than the one there is. */
  keepList(person: PersonId, list: ListContents): void {
    const current = this.list(person);
    if (current !== undefined && current.updatedAt > list.updatedAt) return;
    this.db.run('UPDATE syncs SET list_json = ? WHERE person = ?', JSON.stringify(list), person);
  }

  river(person: PersonId): RiverFeeds | undefined {
    const json = this.jsonOf(person, 'river_json');
    return json === undefined ? undefined : riverFeedsSchema.parse(JSON.parse(json));
  }

  keepRiver(person: PersonId, river: RiverFeeds): void {
    this.db.run('UPDATE syncs SET river_json = ? WHERE person = ?', JSON.stringify(river), person);
  }

  opmlWompAnswered(person: PersonId): void {
    this.db.run(
      `UPDATE syncs SET list_problem = NULL, list_failing_since = NULL, refused_at = NULL
       WHERE person = ?`,
      person,
    );
  }

  opmlWompFailed(person: PersonId, problem: ListsProblem, now: Date): void {
    this.db.run(
      `UPDATE syncs SET list_problem = ?, list_failing_since = coalesce(list_failing_since, ?)
       WHERE person = ?`,
      problem,
      now.getTime(),
      person,
    );
    this.noteRefusal(person, problem, now);
  }

  riverWompAnswered(person: PersonId): void {
    this.db.run(
      'UPDATE syncs SET river_problem = NULL, river_failing_since = NULL WHERE person = ?',
      person,
    );
  }

  riverWompFailed(person: PersonId, problem: RiverProblem, now: Date): void {
    this.db.run(
      `UPDATE syncs SET river_problem = ?, river_failing_since = coalesce(river_failing_since, ?)
       WHERE person = ?`,
      problem,
      now.getTime(),
      person,
    );
    this.noteRefusal(person, problem, now);
  }

  /**
   * Whether AuthWomp has refused the person's connection and not accepted it since. They may no
   * longer use ReaderWomp, or they ended the connection. AuthWomp does not say which.
   */
  isRefused(person: PersonId): boolean {
    const sql = 'SELECT 1 FROM syncs WHERE person = ? AND refused_at IS NOT NULL';
    return this.db.get(sql, person) !== undefined;
  }

  /** Whether OpmlWomp has said what is in this list, so that no feeds means that it has none. */
  hasContents({ person, listId, riverId }: Link): boolean {
    const sql = `SELECT 1 FROM syncs
      WHERE person = ? AND list_id = ? AND river_id = ? AND list_json IS NOT NULL`;
    return this.db.get(sql, person, listId, riverId) !== undefined;
  }

  progress(person: PersonId): Progress {
    const row = this.db.get(
      'SELECT cursor, pass, is_whole_pass FROM syncs WHERE person = ?',
      person,
    );
    if (row === undefined) throw new Error('This person’s sync has not begun');
    return {
      cursor: (row.cursor as string | null) ?? undefined,
      pass: row.pass as number,
      isWholePass: row.is_whole_pass === 1,
    };
  }

  advance(person: PersonId, cursor: string): void {
    this.db.run('UPDATE syncs SET cursor = ? WHERE person = ?', cursor, person);
  }

  /** Everything that RiverWomp offers is here now. */
  finish(person: PersonId, now: Date): void {
    this.db.run(
      'UPDATE syncs SET is_whole_pass = 0, finished_at = ? WHERE person = ?',
      now.getTime(),
      person,
    );
  }

  startFromTheBeginning(person: PersonId): void {
    this.db.run(
      'UPDATE syncs SET cursor = NULL, pass = pass + 1, is_whole_pass = 1 WHERE person = ?',
      person,
    );
  }

  private noteRefusal(person: PersonId, problem: ListsProblem | RiverProblem, now: Date): void {
    if (problem !== 'disconnected') return;
    this.db.run(
      'UPDATE syncs SET refused_at = coalesce(refused_at, ?) WHERE person = ?',
      now.getTime(),
      person,
    );
  }

  private changeLink({ person, listId, riverId }: Link): void {
    this.db.run(
      `UPDATE syncs SET list_json = iif(list_id = ?1, list_json, NULL), list_id = ?1, river_id = ?2,
         river_json = NULL, finished_at = NULL, list_problem = NULL, list_failing_since = NULL,
         river_problem = NULL, river_failing_since = NULL WHERE person = ?3`,
      listId,
      riverId,
      person,
    );
    // Another river can use the same numbers for other feeds.
    this.db.run('UPDATE feeds SET river_feed_id = NULL WHERE person = ?', person);
    this.startFromTheBeginning(person);
  }

  private jsonOf(person: PersonId, column: 'list_json' | 'river_json'): string | undefined {
    const row = this.db.get(`SELECT ${column} AS json FROM syncs WHERE person = ?`, person);
    return (row?.json as string | null | undefined) ?? undefined;
  }
}

function dateOf(value: Row[string] | undefined): Date | undefined {
  return typeof value === 'number' ? new Date(value) : undefined;
}

function failureOf<Problem extends string>(
  problem: Row[string] | undefined,
  since: Row[string] | undefined,
): Failure<Problem> | undefined {
  const at = dateOf(since);
  return typeof problem === 'string' && at ? { problem: problem as Problem, since: at } : undefined;
}
