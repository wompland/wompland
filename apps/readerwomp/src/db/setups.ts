import type { PersonScope } from '@wompland/domain';

import type { PersonId } from '../person.ts';
import type { Connection, Setup } from '../setup.ts';
import type { Database, Row } from './database.ts';

/** What setup has done for each person. */
export class SetupRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  of(person: PersonId): Setup {
    const connection = this.db.get('SELECT * FROM connections WHERE person = ?', person);
    const list = this.db.get('SELECT list_id FROM linked_lists WHERE person = ?', person);
    return {
      ...(connection && { connection: toConnection(connection) }),
      ...(list && { listId: list.list_id as string }),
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
