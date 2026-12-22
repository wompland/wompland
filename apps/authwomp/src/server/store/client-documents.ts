import type { StoredDocument } from '../../core/client-document.ts';
import type { ClientId } from '../../core/ids.ts';
import type { Database } from './database.ts';
import { clientDocumentRowSchema } from './rows.ts';

/** The apps that have an address, with the document last read from there. */
export class ClientDocumentStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  find(clientId: string): StoredDocument | undefined {
    const row = this.#db
      .prepare('SELECT * FROM client_documents WHERE client_id = ?')
      .get(clientId);
    return row === undefined ? undefined : clientDocumentRowSchema.parse(row);
  }

  list(): StoredDocument[] {
    return this.#db
      .prepare('SELECT * FROM client_documents')
      .all()
      .map((row) => clientDocumentRowSchema.parse(row));
  }

  findByAddress(address: string): StoredDocument | undefined {
    const row = this.#db.prepare('SELECT * FROM client_documents WHERE address = ?').get(address);
    return row === undefined ? undefined : clientDocumentRowSchema.parse(row);
  }

  /** Gives the app an address. A document from another address is forgotten. */
  setAddress(clientId: ClientId, address: string): void {
    if (this.find(clientId)?.address === address) return;
    this.#db
      .prepare(
        `INSERT INTO client_documents (client_id, address) VALUES (?, ?)
         ON CONFLICT (client_id) DO UPDATE SET address = excluded.address, document = NULL,
           read_at = NULL, failing_since = NULL, failure = NULL`,
      )
      .run(clientId, address);
  }

  removeAddress(clientId: ClientId): void {
    this.#db.prepare('DELETE FROM client_documents WHERE client_id = ?').run(clientId);
  }

  /**
   * Keeps a document that was asked for at `askedAt`, and says whether it did. It does not when the
   * app's address changed meanwhile, or when a document that was asked for later is already here.
   */
  recordRead({ clientId, address }: StoredDocument, text: string, askedAt: string): boolean {
    const { changes } = this.#db
      .prepare(
        `UPDATE client_documents SET document = ?, read_at = ?, failing_since = NULL, failure = NULL
         WHERE client_id = ? AND address = ? AND (read_at IS NULL OR read_at <= ?)`,
      )
      .run(text, askedAt, clientId, address, askedAt);
    return changes === 1;
  }

  /** Keeps why a reading that began at `askedAt` failed. The last good document stays. */
  recordFailure({ clientId, address }: StoredDocument, reason: string, askedAt: string): void {
    this.#db
      .prepare(
        `UPDATE client_documents SET failing_since = COALESCE(failing_since, ?), failure = ?
         WHERE client_id = ? AND address = ? AND (read_at IS NULL OR read_at <= ?)`,
      )
      .run(askedAt, reason, clientId, address, askedAt);
  }
}
