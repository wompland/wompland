import type { Database } from '@wompland/sqlite';

import { ownerId, type OwnerId } from '../owner.ts';

/**
 * What RiverWomp has read of a list. The copy for everyone is stored under the list's address.
 * The copy of a private list is for its owner alone, and is stored under a key of its own, so
 * nothing that looks for the address finds it.
 */
export interface ListCopy {
  key: string;
  address: string;
}

export const openCopy = (address: string): ListCopy => ({ key: address, address });

/** Which stored copies are of private lists, and whose. */
export class PrivateListRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** The person's own copy of the list at an address. */
  copyFor(owner: OwnerId, address: string): ListCopy | undefined {
    const row = this.db.get(
      'SELECT list_key FROM private_lists WHERE owner = ? AND address = ?',
      owner,
      address,
    );
    return row && { key: row.list_key as string, address };
  }

  /** Whether the person's private list was at this address when RiverWomp last read it. */
  isReadFor(owner: OwnerId, address: string): boolean {
    const row = this.db.get(
      `SELECT 1 FROM private_lists JOIN lists ON opml_url = list_key
       WHERE owner = ? AND address = ? AND when_fetched IS NOT NULL`,
      owner,
      address,
    );
    return row !== undefined;
  }

  /** Every private copy of the list at an address. More than one when the address changed hands. */
  copiesOf(address: string): { key: string; owner: OwnerId }[] {
    return this.db
      .all('SELECT list_key, owner FROM private_lists WHERE address = ?', address)
      .map((row) => ({ key: row.list_key as string, owner: ownerId(row.owner as string) }));
  }

  /** The keys of the copies that a private river of their owner shows. */
  keysInUse(): string[] {
    return this.db
      .all(
        `SELECT list_key FROM private_lists l
         JOIN private_rivers r ON r.owner = l.owner AND r.opml_url = l.address`,
      )
      .map((row) => row.list_key as string);
  }

  /** The person's copy, made empty when there is none. No river can name its key, which is no web address. */
  ensure(owner: OwnerId, address: string): ListCopy {
    const key = `private:${owner} ${address}`;
    this.db.run('INSERT OR IGNORE INTO lists (opml_url) VALUES (?)', key);
    this.db.run(
      'INSERT OR IGNORE INTO private_lists (list_key, address, owner) VALUES (?, ?, ?)',
      key,
      address,
      owner,
    );
    return { key, address };
  }
}
