import type { SQLOutputValue } from 'node:sqlite';
import { DatabaseSync } from 'node:sqlite';
import type { AppAccess, Group } from '../core/access.ts';
import { STARTING_GROUPS } from '../core/access.ts';
import type { Identity, Passkey, ProviderId, UpstreamProfile, User } from '../core/account.ts';
import type { Scope } from '../core/claims.ts';
import type { Client } from '../core/client.ts';
import type { ClientId, GroupId, UserId } from '../core/ids.ts';
import { hashToken, newClientId, newGroupId, newUserId, randomToken } from '../core/ids.ts';
import { NotFoundError } from './errors.ts';
import {
  clientRowSchema,
  codeRowSchema,
  groupRowSchema,
  identityRowSchema,
  passkeyRowSchema,
  refreshRowSchema,
  tokenRowSchema,
  userRowSchema,
} from './schemas.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * MINUTE;
export const CODE_LIFETIME_MS = 60 * SECOND;
export const ACCESS_TOKEN_LIFETIME_MS = 60 * MINUTE;
/** How long an app can keep rechecking a sign-in before the person signs in again. */
export const REFRESH_TOKEN_LIFETIME_MS = 30 * 24 * 60 * MINUTE;
/** How far back email sends are counted. */
export const EMAIL_SEND_MEMORY_MS = 60 * MINUTE;

export type TicketKind = 'oauth' | 'email' | 'passkey-register' | 'passkey-signin';
export const TICKET_LIFETIME_MS: Record<TicketKind, number> = {
  oauth: 10 * MINUTE,
  email: 15 * MINUTE,
  'passkey-register': 10 * MINUTE,
  'passkey-signin': 10 * MINUTE,
};

export interface Session {
  userId: UserId;
  /** When the person signed in, in seconds since the epoch, for the `auth_time` claim. */
  authTime: number;
}

/** What an authorization code stands for, checked again when the code is redeemed. */
export interface CodeGrant {
  clientId: ClientId;
  userId: UserId;
  redirectUri: string;
  scopes: Scope[];
  nonce?: string;
  codeChallenge: string;
  authTime: number;
}

/** A code that was just redeemed, with the hash its tokens keep. */
export type RedeemedCode = CodeGrant & { codeHash: string };

export interface TokenGrant {
  /** The code the sign-in came from. Using it again revokes every token that has it. */
  codeHash: string;
  clientId: ClientId;
  userId: UserId;
  scopes: Scope[];
}

/** A sign-in an app may recheck. It keeps `authTime`, since rechecking is not signing in again. */
export interface RefreshGrant extends TokenGrant {
  authTime: number;
}

export interface StoredSigningKey {
  kid: string;
  privateJwk: string;
}

/** What an admin can change about an app. */
export interface ClientSettings {
  name: string;
  redirectUris: string[];
  access: AppAccess;
  homeUrl?: string | undefined;
  logoUrl?: string | undefined;
}

export interface UserDraft {
  name: string;
  picture?: string | undefined;
  isAdmin: boolean;
}

export interface ClientDraft extends ClientSettings {
  secretHash: string | null;
  createdBy: UserId;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    username TEXT,
    picture TEXT,
    is_admin INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS identities (
    provider TEXT NOT NULL,
    subject TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users (id),
    verified_emails TEXT NOT NULL,
    username TEXT,
    profile_url TEXT,
    created_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL,
    PRIMARY KEY (provider, subject)
  );
  CREATE INDEX IF NOT EXISTS identities_by_user ON identities (user_id);
  CREATE TABLE IF NOT EXISTS passkeys (
    credential_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id),
    public_key BLOB NOT NULL,
    counter INTEGER NOT NULL,
    transports TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS clients (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    redirect_uris TEXT NOT NULL,
    secret_hash TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    access TEXT NOT NULL DEFAULT 'everyone',
    home_url TEXT,
    logo_url TEXT
  );
  CREATE TABLE IF NOT EXISTS user_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    is_default INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS user_groups_one_default ON user_groups (is_default)
    WHERE is_default = 1;
  CREATE TABLE IF NOT EXISTS group_members (
    group_id TEXT NOT NULL REFERENCES user_groups (id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, group_id)
  );
  CREATE TABLE IF NOT EXISTS client_groups (
    client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
    group_id TEXT NOT NULL REFERENCES user_groups (id) ON DELETE CASCADE,
    PRIMARY KEY (client_id, group_id)
  );
  CREATE TABLE IF NOT EXISTS signing_keys (
    kid TEXT PRIMARY KEY,
    private_jwk TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    auth_time INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS codes (
    code_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    scopes TEXT NOT NULL,
    nonce TEXT,
    code_challenge TEXT NOT NULL,
    auth_time INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS redeemed_codes (
    code_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS access_tokens (
    token_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    scopes TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    code_hash TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS refresh_tokens (
    token_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    scopes TEXT NOT NULL,
    auth_time INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    code_hash TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS email_sends (
    email TEXT NOT NULL,
    ip TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS email_sends_by_email ON email_sends (email);
  CREATE INDEX IF NOT EXISTS email_sends_by_ip ON email_sends (ip);
  CREATE TABLE IF NOT EXISTS tickets (
    id_hash TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    data TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
`;

/** Columns added since a table was first released, for databases made before them. */
const ADDED_COLUMNS = [
  ['users', 'username', 'TEXT'],
  ['clients', 'access', "TEXT NOT NULL DEFAULT 'everyone'"],
  ['clients', 'home_url', 'TEXT'],
  ['clients', 'logo_url', 'TEXT'],
  ['access_tokens', 'code_hash', "TEXT NOT NULL DEFAULT ''"],
] as const;

/** Indexes on added columns, made once the columns are there. */
const ADDED_INDEXES = `
  CREATE UNIQUE INDEX IF NOT EXISTS users_by_username ON users (username);
`;

const SELECT_CLIENTS = `SELECT clients.*, (
    SELECT json_group_array(group_id) FROM client_groups WHERE client_id = clients.id
  ) AS group_ids FROM clients`;

const EXPIRING_TABLES = [
  'sessions',
  'codes',
  'redeemed_codes',
  'access_tokens',
  'refresh_tokens',
  'email_sends',
  'tickets',
] as const;

/**
 * Every persisted row in SQLite: accounts, clients, the signing key, and the
 * short-lived secrets (sessions, codes, tokens, tickets), which are stored
 * only as hashes. Every row is parsed on the way out.
 */
export class Store {
  readonly #db: DatabaseSync;
  readonly #now: () => number;

  /** `now` returns milliseconds since the epoch; tests pass a clock they control. */
  constructor(path: string, now: () => number = Date.now) {
    this.#db = new DatabaseSync(path);
    this.#db.exec(SCHEMA);
    this.#now = now;
    this.#addMissingColumns();
    this.#db.exec(ADDED_INDEXES);
    this.#startGroups();
  }

  close(): void {
    this.#db.close();
  }

  // Users

  countUsers(): number {
    const row = this.#db.prepare('SELECT COUNT(*) AS count FROM users').get();
    return Number(row?.['count']);
  }

  /** Creates a user in the default group, with no way to sign in yet. */
  createUser(draft: UserDraft): User {
    const user: User = {
      id: newUserId(),
      name: draft.name,
      isAdmin: draft.isAdmin,
      createdAt: this.#timestamp(),
    };
    if (draft.picture !== undefined) user.picture = draft.picture;
    this.#transaction(() => this.#insertUser(user));
    return user;
  }

  /** Creates the user and the identity they signed up with together, so no account is left without a sign-in. */
  signUp(draft: UserDraft, profile: UpstreamProfile): User {
    return this.#transaction(() => {
      const user = this.createUser(draft);
      this.recordIdentity(user.id, profile);
      return user;
    });
  }

  getUser(id: UserId): User {
    const row = this.#db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (row === undefined) throw new NotFoundError(`No user with id ${id}`);
    return userRowSchema.parse(row);
  }

  listUsers(): User[] {
    return this.#db
      .prepare('SELECT * FROM users ORDER BY created_at, rowid')
      .all()
      .map((row) => userRowSchema.parse(row));
  }

  renameUser(id: UserId, name: string): void {
    this.getUser(id);
    this.#db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, id);
  }

  findUserByUsername(username: string): User | undefined {
    const row = this.#db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    return row === undefined ? undefined : userRowSchema.parse(row);
  }

  /** Gives the user this username and frees their old one. It must not be someone else's. */
  setUsername(id: UserId, username: string): void {
    this.getUser(id);
    this.#db.prepare('UPDATE users SET username = ? WHERE id = ?').run(username, id);
  }

  setAdmin(id: UserId, isAdmin: boolean): void {
    this.getUser(id);
    this.#db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(isAdmin ? 1 : 0, id);
  }

  // Groups

  listGroups(): Group[] {
    return this.#db
      .prepare('SELECT * FROM user_groups ORDER BY rowid')
      .all()
      .map((row) => groupRowSchema.parse(row));
  }

  getGroup(id: string): Group {
    const row = this.#db.prepare('SELECT * FROM user_groups WHERE id = ?').get(id);
    if (row === undefined) throw new NotFoundError(`No group with id ${id}`);
    return groupRowSchema.parse(row);
  }

  findGroupByName(name: string): Group | undefined {
    const row = this.#db.prepare('SELECT * FROM user_groups WHERE name = ?').get(name);
    return row === undefined ? undefined : groupRowSchema.parse(row);
  }

  createGroup(name: string): Group {
    const group: Group = { id: newGroupId(), name, isDefault: false };
    this.#db
      .prepare('INSERT INTO user_groups (id, name, is_default) VALUES (?, ?, 0)')
      .run(group.id, group.name);
    return group;
  }

  renameGroup(id: GroupId, name: string): void {
    this.getGroup(id);
    this.#db.prepare('UPDATE user_groups SET name = ? WHERE id = ?').run(name, id);
  }

  /** Makes this the group new accounts join, in place of the one before it. */
  setDefaultGroup(id: GroupId): void {
    this.getGroup(id);
    this.#transaction(() => {
      this.#db.exec('UPDATE user_groups SET is_default = 0 WHERE is_default = 1');
      this.#db.prepare('UPDATE user_groups SET is_default = 1 WHERE id = ?').run(id);
    });
  }

  /** Deletes the group, its memberships and the access it gave. The default group stays. */
  deleteGroup(id: GroupId): void {
    this.#db.prepare('DELETE FROM user_groups WHERE id = ? AND is_default = 0').run(id);
  }

  /** Which groups each person is in; a person in none has no entry. */
  groupIdsByUser(): Map<UserId, GroupId[]> {
    const byUser = new Map<UserId, GroupId[]>();
    for (const row of this.#db.prepare('SELECT user_id, group_id FROM group_members').all()) {
      const userId = row['user_id'] as UserId;
      byUser.set(userId, [...(byUser.get(userId) ?? []), row['group_id'] as GroupId]);
    }
    return byUser;
  }

  listGroupIds(userId: UserId): GroupId[] {
    return this.#db
      .prepare('SELECT group_id FROM group_members WHERE user_id = ?')
      .all(userId)
      .map((row) => row['group_id'] as GroupId);
  }

  setUserGroups(userId: UserId, groupIds: GroupId[]): void {
    this.getUser(userId);
    this.#transaction(() => {
      this.#db.prepare('DELETE FROM group_members WHERE user_id = ?').run(userId);
      const add = this.#db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)');
      for (const groupId of new Set(groupIds)) add.run(groupId, userId);
    });
  }

  // Identities

  findIdentityOwner(provider: ProviderId, subject: string): UserId | undefined {
    const row = this.#db
      .prepare('SELECT * FROM identities WHERE provider = ? AND subject = ?')
      .get(provider, subject);
    return row === undefined ? undefined : identityRowSchema.parse(row).userId;
  }

  /** The users who hold an identity verified for any of `emails`. */
  findVerifiedEmailOwners(emails: string[]): UserId[] {
    if (emails.length === 0) return [];
    const rows = this.#db
      .prepare(
        `SELECT DISTINCT identities.user_id AS user_id
         FROM identities, json_each(identities.verified_emails) AS email
         WHERE email.value IN (${emails.map(() => '?').join(', ')})`,
      )
      .all(...emails);
    return rows.map((row) => row['user_id'] as UserId);
  }

  /** Attaches the identity to the user, or refreshes what the provider last told us about it. */
  recordIdentity(userId: UserId, profile: UpstreamProfile): void {
    const now = this.#timestamp();
    this.#db
      .prepare(
        `INSERT INTO identities (provider, subject, user_id, verified_emails, username,
           profile_url, created_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (provider, subject) DO UPDATE SET verified_emails = excluded.verified_emails,
           username = excluded.username, profile_url = excluded.profile_url,
           last_used_at = excluded.last_used_at`,
      )
      .run(
        profile.provider,
        profile.subject,
        userId,
        JSON.stringify(profile.verifiedEmails),
        profile.username ?? null,
        profile.profileUrl ?? null,
        now,
        now,
      );
  }

  /** Detaches the identity from its user. Someone else's identity is left alone. */
  deleteIdentity(userId: UserId, provider: ProviderId, subject: string): void {
    this.#db
      .prepare('DELETE FROM identities WHERE user_id = ? AND provider = ? AND subject = ?')
      .run(userId, provider, subject);
  }

  listIdentities(userId: UserId): Identity[] {
    return this.#db
      .prepare('SELECT * FROM identities WHERE user_id = ? ORDER BY created_at, rowid')
      .all(userId)
      .map((row) => identityRowSchema.parse(row));
  }

  // Passkeys

  addPasskey(passkey: Omit<Passkey, 'createdAt'>): void {
    this.#db
      .prepare(
        `INSERT INTO passkeys (credential_id, user_id, public_key, counter, transports, name,
           created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        passkey.credentialId,
        passkey.userId,
        passkey.publicKey,
        passkey.counter,
        JSON.stringify(passkey.transports),
        passkey.name,
        this.#timestamp(),
      );
  }

  findPasskey(credentialId: string): Passkey | undefined {
    const row = this.#db
      .prepare('SELECT * FROM passkeys WHERE credential_id = ?')
      .get(credentialId);
    return row === undefined ? undefined : passkeyRowSchema.parse(row);
  }

  listPasskeys(userId: UserId): Passkey[] {
    return this.#db
      .prepare('SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at, rowid')
      .all(userId)
      .map((row) => passkeyRowSchema.parse(row));
  }

  updatePasskeyCounter(credentialId: string, counter: number): void {
    this.#db
      .prepare('UPDATE passkeys SET counter = ? WHERE credential_id = ?')
      .run(counter, credentialId);
  }

  deletePasskey(userId: UserId, credentialId: string): void {
    this.#db
      .prepare('DELETE FROM passkeys WHERE user_id = ? AND credential_id = ?')
      .run(userId, credentialId);
  }

  // Clients

  createClient(draft: ClientDraft): Client {
    const id = newClientId();
    this.#transaction(() => {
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
          this.#timestamp(),
          draft.access.kind,
          draft.homeUrl ?? null,
          draft.logoUrl ?? null,
        );
      this.#setClientGroups(id, draft.access);
    });
    return this.getClient(id);
  }

  findClient(id: string): Client | undefined {
    const row = this.#db.prepare(`${SELECT_CLIENTS} WHERE id = ?`).get(id);
    return row === undefined ? undefined : clientRowSchema.parse(row);
  }

  getClient(id: string): Client {
    const client = this.findClient(id);
    if (client === undefined) throw new NotFoundError(`No client with id ${id}`);
    return client;
  }

  listClients(): Client[] {
    return this.#db
      .prepare(`${SELECT_CLIENTS} ORDER BY name COLLATE NOCASE`)
      .all()
      .map((row) => clientRowSchema.parse(row));
  }

  updateClient(id: ClientId, settings: ClientSettings): void {
    this.getClient(id);
    this.#transaction(() => {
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

  setClientSecretHash(id: ClientId, secretHash: string | null): void {
    this.getClient(id);
    this.#db.prepare('UPDATE clients SET secret_hash = ? WHERE id = ?').run(secretHash, id);
  }

  /** Deletes the client with its unredeemed codes and live tokens. */
  deleteClient(id: ClientId): void {
    this.getClient(id);
    this.#transaction(() => {
      this.#db.prepare('DELETE FROM codes WHERE client_id = ?').run(id);
      this.#db.prepare('DELETE FROM access_tokens WHERE client_id = ?').run(id);
      this.#db.prepare('DELETE FROM refresh_tokens WHERE client_id = ?').run(id);
      this.#db.prepare('DELETE FROM clients WHERE id = ?').run(id);
    });
  }

  // Signing keys

  findSigningKey(): StoredSigningKey | undefined {
    const row = this.#db
      .prepare('SELECT kid, private_jwk FROM signing_keys ORDER BY created_at DESC LIMIT 1')
      .get();
    if (row === undefined) return undefined;
    return { kid: String(row['kid']), privateJwk: String(row['private_jwk']) };
  }

  saveSigningKey(key: StoredSigningKey): void {
    this.#db
      .prepare('INSERT INTO signing_keys (kid, private_jwk, created_at) VALUES (?, ?, ?)')
      .run(key.kid, key.privateJwk, this.#timestamp());
  }

  // Sessions

  /** Starts a session and returns its id, which only the browser cookie holds. */
  createSession(userId: UserId): string {
    this.#deleteExpired();
    const id = randomToken();
    const now = this.#now();
    this.#db
      .prepare('INSERT INTO sessions (id_hash, user_id, auth_time, expires_at) VALUES (?, ?, ?, ?)')
      .run(hashToken(id), userId, Math.floor(now / SECOND), now + SESSION_LIFETIME_MS);
    return id;
  }

  findSession(id: string): Session | undefined {
    const row = this.#db
      .prepare('SELECT user_id, auth_time FROM sessions WHERE id_hash = ? AND expires_at > ?')
      .get(hashToken(id), this.#now());
    if (row === undefined) return undefined;
    return { userId: row['user_id'] as UserId, authTime: Number(row['auth_time']) };
  }

  deleteSession(id: string): void {
    this.#db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(hashToken(id));
  }

  // Authorization codes

  createCode(grant: CodeGrant): string {
    this.#deleteExpired();
    const code = randomToken();
    this.#db
      .prepare(
        `INSERT INTO codes (code_hash, client_id, user_id, redirect_uri, scopes, nonce,
           code_challenge, auth_time, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        hashToken(code),
        grant.clientId,
        grant.userId,
        grant.redirectUri,
        JSON.stringify(grant.scopes),
        grant.nonce ?? null,
        grant.codeChallenge,
        grant.authTime,
        this.#now() + CODE_LIFETIME_MS,
      );
    return code;
  }

  /**
   * Redeems a code: it is deleted whether or not it is still valid, so it
   * works at most once. A code presented again means it leaked (RFC 6749
   * 4.1.2), so every token its first use led to is revoked. Redeemed codes
   * are remembered until those tokens would have expired anyway.
   */
  takeCode(code: string): RedeemedCode | undefined {
    const codeHash = hashToken(code);
    const redeemed = this.#db
      .prepare('SELECT 1 FROM redeemed_codes WHERE code_hash = ?')
      .get(codeHash);
    if (redeemed !== undefined) {
      this.#db.prepare('DELETE FROM access_tokens WHERE code_hash = ?').run(codeHash);
      this.#db.prepare('DELETE FROM refresh_tokens WHERE code_hash = ?').run(codeHash);
      return undefined;
    }
    const row = this.#db.prepare('DELETE FROM codes WHERE code_hash = ? RETURNING *').get(codeHash);
    if (row === undefined) return undefined;
    const expiresAt = Number(row['expires_at']);
    this.#db
      .prepare('INSERT INTO redeemed_codes (code_hash, expires_at) VALUES (?, ?)')
      .run(codeHash, expiresAt + REFRESH_TOKEN_LIFETIME_MS);
    if (expiresAt <= this.#now()) return undefined;
    return { ...codeRowSchema.parse(row), codeHash };
  }

  // Access tokens

  createAccessToken(grant: TokenGrant): string {
    this.#deleteExpired();
    const token = randomToken();
    this.#db
      .prepare(
        `INSERT INTO access_tokens (token_hash, client_id, user_id, scopes, expires_at, code_hash)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        hashToken(token),
        grant.clientId,
        grant.userId,
        JSON.stringify(grant.scopes),
        this.#now() + ACCESS_TOKEN_LIFETIME_MS,
        grant.codeHash,
      );
    return token;
  }

  findAccessToken(token: string): TokenGrant | undefined {
    const row = this.#db
      .prepare('SELECT * FROM access_tokens WHERE token_hash = ? AND expires_at > ?')
      .get(hashToken(token), this.#now());
    return row === undefined ? undefined : tokenRowSchema.parse(row);
  }

  // Refresh tokens

  createRefreshToken(grant: RefreshGrant): string {
    this.#deleteExpired();
    const token = randomToken();
    this.#db
      .prepare(
        `INSERT INTO refresh_tokens (token_hash, client_id, user_id, scopes, auth_time, expires_at,
           code_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        hashToken(token),
        grant.clientId,
        grant.userId,
        JSON.stringify(grant.scopes),
        grant.authTime,
        this.#now() + REFRESH_TOKEN_LIFETIME_MS,
        grant.codeHash,
      );
    return token;
  }

  findRefreshToken(token: string): RefreshGrant | undefined {
    const row = this.#db
      .prepare('SELECT * FROM refresh_tokens WHERE token_hash = ? AND expires_at > ?')
      .get(hashToken(token), this.#now());
    return row === undefined ? undefined : refreshRowSchema.parse(row);
  }

  // Email sends

  /** Counts a send toward the limits and returns its id, for forgetEmailSend if the send fails. */
  recordEmailSend(send: { email: string; ip: string }): number {
    this.#deleteExpired();
    const now = this.#now();
    const { lastInsertRowid } = this.#db
      .prepare('INSERT INTO email_sends (email, ip, sent_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(send.email, send.ip, now, now + EMAIL_SEND_MEMORY_MS);
    return Number(lastInsertRowid);
  }

  forgetEmailSend(id: number): void {
    this.#db.prepare('DELETE FROM email_sends WHERE rowid = ?').run(id);
  }

  /** How many email links went to this address, or were asked for from this IP, in the last `withinMs`. */
  countEmailSends(by: { email: string } | { ip: string }, withinMs: number): number {
    const [column, value] = 'email' in by ? ['email', by.email] : ['ip', by.ip];
    const row = this.#db
      .prepare(`SELECT COUNT(*) AS count FROM email_sends WHERE ${column} = ? AND sent_at > ?`)
      .get(value, this.#now() - withinMs);
    return Number(row?.['count']);
  }

  // Tickets

  /** Stores one-time `data` and returns the ticket id that redeems it. */
  createTicket(kind: TicketKind, data: unknown): string {
    this.#deleteExpired();
    const id = randomToken();
    this.#db
      .prepare('INSERT INTO tickets (id_hash, kind, data, expires_at) VALUES (?, ?, ?, ?)')
      .run(hashToken(id), kind, JSON.stringify(data), this.#now() + TICKET_LIFETIME_MS[kind]);
    return id;
  }

  /** Reads a ticket without redeeming it. Undefined when it is unknown, expired, used, or of another kind. */
  findTicket(kind: TicketKind, id: string): unknown {
    return this.#ticketData(
      kind,
      this.#db
        .prepare('SELECT kind, data, expires_at FROM tickets WHERE id_hash = ?')
        .get(hashToken(id)),
    );
  }

  /** Redeems a ticket once. Undefined when it is unknown, expired, used, or of another kind. */
  takeTicket(kind: TicketKind, id: string): unknown {
    return this.#ticketData(
      kind,
      this.#db
        .prepare('DELETE FROM tickets WHERE id_hash = ? RETURNING kind, data, expires_at')
        .get(hashToken(id)),
    );
  }

  #ticketData(kind: TicketKind, row: Record<string, SQLOutputValue> | undefined): unknown {
    if (row === undefined) return undefined;
    if (row['kind'] !== kind || Number(row['expires_at']) <= this.#now()) return undefined;
    return JSON.parse(String(row['data']));
  }

  #addMissingColumns(): void {
    for (const [table, column, definition] of ADDED_COLUMNS) {
      const exists = this.#db
        .prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?')
        .get(table, column);
      if (exists === undefined) {
        this.#db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
    }
  }

  /** Makes the starting groups when there are none, and puts everyone already here in the default one. */
  #startGroups(): void {
    if (this.listGroups().length > 0) return;
    this.#transaction(() => {
      const [first] = STARTING_GROUPS.map((name) => this.createGroup(name));
      if (first === undefined) return;
      this.#db.prepare('UPDATE user_groups SET is_default = 1 WHERE id = ?').run(first.id);
      this.#db
        .prepare('INSERT INTO group_members (group_id, user_id) SELECT ?, id FROM users')
        .run(first.id);
    });
  }

  #insertUser(user: User): void {
    this.#db
      .prepare('INSERT INTO users (id, name, picture, is_admin, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(user.id, user.name, user.picture ?? null, user.isAdmin ? 1 : 0, user.createdAt);
    this.#db
      .prepare(
        `INSERT INTO group_members (group_id, user_id)
         SELECT id, ? FROM user_groups WHERE is_default = 1`,
      )
      .run(user.id);
  }

  /** Runs `work` so that all of its writes happen, or none. Inside another transaction it is part of that one. */
  #transaction<T>(work: () => T): T {
    if (this.#db.isTransaction) return work();
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  #deleteExpired(): void {
    const now = this.#now();
    for (const table of EXPIRING_TABLES) {
      this.#db.prepare(`DELETE FROM ${table} WHERE expires_at <= ?`).run(now);
    }
  }

  #timestamp(): string {
    return new Date(this.#now()).toISOString();
  }
}
