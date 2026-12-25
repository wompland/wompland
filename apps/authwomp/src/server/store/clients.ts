import type { WompScope } from '@wompland/domain';
import type { AppAccess } from '../../core/access.ts';
import { isAgent } from '../../core/agent.ts';
import type { Authentication, ClientKey } from '../../core/client-authentication.ts';
import type { Client, ClientApi } from '../../core/client.ts';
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
  api?: ClientApi | undefined;
  mayAskFor: WompScope[];
  mayConnect: boolean;
  isPartOfWompLand: boolean;
  authentication: Authentication;
}

export interface ClientDraft extends ClientSettings {
  /** Set for an app that names itself by the address of its document. Others get a new one. */
  id?: ClientId;
  createdBy: UserId;
}

const SELECT_CLIENTS = `SELECT clients.*, (
    SELECT json_group_array(group_id) FROM client_groups WHERE client_id = clients.id
  ) AS group_ids, (
    SELECT json_group_array(scope) FROM client_scopes WHERE client_id = clients.id
  ) AS may_ask_for, (
    SELECT json_group_array(json_object('kid', kid, 'x', x, 'y', y)) FROM client_keys
    WHERE client_id = clients.id
  ) AS keys FROM clients`;

/**
 * What `secret_hash` holds for an app with keys. No secret has this hash. It is not NULL, which
 * means a public app, also to an older AuthWomp that knows nothing of keys.
 */
const NO_SECRET = '';

/** The apps registered with AuthWomp, and which groups may use them. */
export class ClientStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  create(draft: ClientDraft): Client {
    const id = draft.id ?? newClientId();
    this.#db.transaction(() => {
      this.#db
        .prepare(
          `INSERT INTO clients (id, name, redirect_uris, secret_hash, created_by, created_at,
             access, home_url, logo_url, api_destination, api_address, may_connect,
             part_of_wompland)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          draft.name,
          JSON.stringify(draft.redirectUris),
          secretHashOf(draft.authentication),
          draft.createdBy,
          this.#db.timestamp(),
          draft.access.kind,
          draft.homeUrl ?? null,
          draft.logoUrl ?? null,
          draft.api?.destination ?? null,
          draft.api?.address ?? null,
          draft.mayConnect ? 1 : 0,
          draft.isPartOfWompLand ? 1 : 0,
        );
      this.#setClientGroups(id, draft.access);
      this.#setScopes(id, draft.mayAskFor);
      this.#setKeys(id, draft.authentication);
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

  /** The app whose API is at `address`, exactly as a token names it. */
  findByApiAddress(address: string): Client | undefined {
    const row = this.#db.prepare(`${SELECT_CLIENTS} WHERE api_address = ?`).get(address);
    return row === undefined ? undefined : clientRowSchema.parse(row);
  }

  list(): Client[] {
    return this.#db
      .prepare(`${SELECT_CLIENTS} ORDER BY name COLLATE NOCASE`)
      .all()
      .map((row) => clientRowSchema.parse(row));
  }

  /** Every client but the agents. Anyone can publish an agent, so it keeps no name from an app. */
  listApps(): Client[] {
    return this.list().filter((client) => !isAgent(client));
  }

  update(id: ClientId, settings: ClientSettings): void {
    this.get(id);
    this.#db.transaction(() => {
      this.#db
        .prepare(
          `UPDATE clients SET name = ?, redirect_uris = ?, secret_hash = ?, access = ?, home_url = ?, logo_url = ?,
             api_destination = ?, api_address = ?, may_connect = ?, part_of_wompland = ?
           WHERE id = ?`,
        )
        .run(
          settings.name,
          JSON.stringify(settings.redirectUris),
          secretHashOf(settings.authentication),
          settings.access.kind,
          settings.homeUrl ?? null,
          settings.logoUrl ?? null,
          settings.api?.destination ?? null,
          settings.api?.address ?? null,
          settings.mayConnect ? 1 : 0,
          settings.isPartOfWompLand ? 1 : 0,
          id,
        );
      this.#setClientGroups(id, settings.access);
      this.#setScopes(id, settings.mayAskFor);
      this.#setKeys(id, settings.authentication);
    });
  }

  #setClientGroups(id: ClientId, access: AppAccess): void {
    this.#db.prepare('DELETE FROM client_groups WHERE client_id = ?').run(id);
    if (access.kind === 'everyone') return;
    const add = this.#db.prepare('INSERT INTO client_groups (client_id, group_id) VALUES (?, ?)');
    for (const groupId of new Set(access.groupIds)) add.run(id, groupId);
  }

  #setScopes(id: ClientId, scopes: WompScope[]): void {
    this.#db.prepare('DELETE FROM client_scopes WHERE client_id = ?').run(id);
    const add = this.#db.prepare('INSERT INTO client_scopes (client_id, scope) VALUES (?, ?)');
    for (const scope of new Set(scopes)) add.run(id, scope);
  }

  #setKeys(id: ClientId, authentication: Authentication): void {
    this.#db.prepare('DELETE FROM client_keys WHERE client_id = ?').run(id);
    const keys: ClientKey[] = authentication.kind === 'keys' ? authentication.keys : [];
    const add = this.#db.prepare(
      'INSERT INTO client_keys (client_id, kid, x, y) VALUES (?, ?, ?, ?)',
    );
    for (const { kid, x, y } of keys) add.run(id, kid, x, y);
  }

  /** Credits the apps `from` registered to `to`. */
  reassignCreator(from: UserId, to: UserId): void {
    this.#db.prepare('UPDATE clients SET created_by = ? WHERE created_by = ?').run(to, from);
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

function secretHashOf(authentication: Authentication): string | null {
  switch (authentication.kind) {
    case 'public':
      return null;
    case 'secret':
      return authentication.hash;
    case 'keys':
      return NO_SECRET;
  }
}
