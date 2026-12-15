import type { AppAccess } from '../../core/access.ts';
import type { Client } from '../../core/client.ts';
import type { ClientId, UserId } from '../../core/ids.ts';
import { newClientId } from '../../core/ids.ts';
import { NotFoundError } from '../errors.ts';
import type { Database } from './database.ts';
import { clientRowSchema } from './rows.ts';

/** What an admin can change about an app. */
export interface ClientSettings {
  name: string;
  redirectUris: string[];
  access: AppAccess;
  homeUrl?: string | undefined;
  logoUrl?: string | undefined;
}

export interface ClientDraft extends ClientSettings {
  secretHash: string | null;
  createdBy: UserId;
}

const SELECT_CLIENTS = `SELECT clients.*, (
    SELECT json_group_array(group_id) FROM client_groups WHERE client_id = clients.id
  ) AS group_ids FROM clients`;

/** The apps registered with AuthWomp, and which groups may use them. */
export class ClientStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  create(draft: ClientDraft): Client {
    const id = newClientId();
    this.#db.transaction(() => {
      this.#db
        .prepare(
          `INSERT INTO clients (id, name, redirect_uris, secret_hash, created_by, created_at,
             access, home_url, logo_url)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          draft.name,
          JSON.stringify(draft.redirectUris),
          draft.secretHash,
          draft.createdBy,
          this.#db.timestamp(),
          draft.access.kind,
          draft.homeUrl ?? null,
          draft.logoUrl ?? null,
        );
      this.#setClientGroups(id, draft.access);
    });
    return this.get(id);
  }

  find(id: string): Client | undefined {
    const row = this.#db.prepare(`${SELECT_CLIENTS} WHERE id = ?`).get(id);
    return row === undefined ? undefined : clientRowSchema.parse(row);
  }

  get(id: string): Client {
    const client = this.find(id);
    if (client === undefined) throw new NotFoundError(`No client with id ${id}`);
    return client;
  }

  list(): Client[] {
    return this.#db
      .prepare(`${SELECT_CLIENTS} ORDER BY name COLLATE NOCASE`)
      .all()
      .map((row) => clientRowSchema.parse(row));
  }

  update(id: ClientId, settings: ClientSettings): void {
    this.get(id);
    this.#db.transaction(() => {
      this.#db
        .prepare(
          `UPDATE clients SET name = ?, redirect_uris = ?, access = ?, home_url = ?, logo_url = ?
           WHERE id = ?`,
        )
        .run(
          settings.name,
          JSON.stringify(settings.redirectUris),
          settings.access.kind,
          settings.homeUrl ?? null,
          settings.logoUrl ?? null,
          id,
        );
      this.#setClientGroups(id, settings.access);
    });
  }

  #setClientGroups(id: ClientId, access: AppAccess): void {
    this.#db.prepare('DELETE FROM client_groups WHERE client_id = ?').run(id);
    if (access.kind === 'everyone') return;
    const add = this.#db.prepare('INSERT INTO client_groups (client_id, group_id) VALUES (?, ?)');
    for (const groupId of new Set(access.groupIds)) add.run(id, groupId);
  }

  /** Credits the apps `from` registered to `to`. */
  reassignCreator(from: UserId, to: UserId): void {
    this.#db.prepare('UPDATE clients SET created_by = ? WHERE created_by = ?').run(to, from);
  }

  setSecretHash(id: ClientId, secretHash: string | null): void {
    this.get(id);
    this.#db.prepare('UPDATE clients SET secret_hash = ? WHERE id = ?').run(secretHash, id);
  }

  /** Deletes the client with its unredeemed codes and live tokens. */
  delete(id: ClientId): void {
    this.get(id);
    this.#db.transaction(() => {
      this.#db.prepare('DELETE FROM codes WHERE client_id = ?').run(id);
      this.#db.prepare('DELETE FROM access_tokens WHERE client_id = ?').run(id);
      this.#db.prepare('DELETE FROM refresh_tokens WHERE client_id = ?').run(id);
      this.#db.prepare('DELETE FROM clients WHERE id = ?').run(id);
    });
  }
}
