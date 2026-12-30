import type { Database, Row } from '@wompland/sqlite';
import type { PersonScope } from '@wompland/domain';

import type { PersonId } from '../person.ts';
import type { Connection, LinkedRiver, Setup } from '../setup.ts';

/** What setup has done for each person. */
export class SetupRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  of(person: PersonId): Setup {
    const connection = this.db.get('SELECT * FROM connections WHERE person = ?', person);
    const list = this.db.get('SELECT * FROM linked_lists WHERE person = ?', person);
    return {
      ...(connection && { connection: toConnection(connection) }),
      ...(list && { listId: list.list_id as string }),
      ...(typeof list?.river_id === 'string' && {
        river: { id: list.river_id, isOurs: list.is_river_ours === 1 },
      }),
    };
  }

  /** Takes the place of the person's earlier connection, whose refresh token AuthWomp has ended. */
  keepConnection(person: PersonId, connection: Connection): void {
    this.db.run(
      `INSERT INTO connections (person, refresh_token, scopes, connected_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (person) DO UPDATE SET refresh_token = excluded.refresh_token,
         scopes = excluded.scopes, connected_at = excluded.connected_at`,
      person,
      connection.refreshToken,
      connection.scopes.join(' '),
      connection.connectedAt.toISOString(),
    );
  }

  /** Does nothing when the person has a linked list. That one has to be unlinked first. */
  linkList(person: PersonId, listId: string): void {
    this.db.run(
      `INSERT INTO linked_lists (person, list_id, linked_at) VALUES (?, ?, ?)
       ON CONFLICT (person) DO NOTHING`,
      person,
      listId,
      new Date().toISOString(),
    );
  }

  /** Everyone with a list that a river reads, so that their posts can be synced. */
  peopleWithRivers(): PersonId[] {
    return this.db
      .all('SELECT person FROM linked_lists WHERE river_id IS NOT NULL ORDER BY linked_at')
      .map(({ person }) => person as PersonId);
  }

  /** Says which river reads the linked list. */
  keepRiver(person: PersonId, { id, isOurs }: LinkedRiver, now: Date): void {
    this.db.run(
      'UPDATE linked_lists SET river_id = ?, is_river_ours = ?, followed_at = ? WHERE person = ?',
      id,
      Number(isOurs),
      now.getTime(),
      person,
    );
  }

  /** When RiverWomp was last asked to follow the person's list. */
  followedAt(person: PersonId): Date | undefined {
    const row = this.db.get('SELECT followed_at FROM linked_lists WHERE person = ?', person);
    return typeof row?.followed_at === 'number' ? new Date(row.followed_at) : undefined;
  }

  unlinkList(person: PersonId): void {
    this.db.run('DELETE FROM linked_lists WHERE person = ?', person);
  }
}

function toConnection(row: Row): Connection {
  return {
    refreshToken: row.refresh_token as string,
    scopes: (row.scopes as string).split(' ').filter(Boolean) as PersonScope[],
    connectedAt: new Date(row.connected_at as string),
  };
}
