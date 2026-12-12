import type { SQLOutputValue } from 'node:sqlite';
import { DatabaseSync } from 'node:sqlite';
import type { Identity, Passkey, ProviderId, UpstreamProfile, User } from '../core/account.ts';
import type { Scope } from '../core/claims.ts';
import type { Client } from '../core/client.ts';
import type { ClientId, UserId } from '../core/ids.ts';
import { hashToken, newClientId, newUserId, randomToken } from '../core/ids.ts';
import { NotFoundError } from './errors.ts';
import {
  clientRowSchema,
  codeRowSchema,
  identityRowSchema,
  passkeyRowSchema,
  tokenRowSchema,
  userRowSchema,
} from './schemas.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * MINUTE;
export const CODE_LIFETIME_MS = 60 * SECOND;
export const ACCESS_TOKEN_LIFETIME_MS = 60 * MINUTE;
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

export interface TokenGrant {
  clientId: ClientId;
  userId: UserId;
  scopes: Scope[];
}

export interface StoredSigningKey {
  kid: string;
  privateJwk: string;
}

export interface ClientDraft {
  name: string;
  redirectUris: string[];
  secretHash: string | null;
  createdBy: UserId;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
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
    created_at TEXT NOT NULL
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
    access_token_hash TEXT,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS access_tokens (
    token_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    scopes TEXT NOT NULL,
    expires_at INTEGER NOT NULL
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

const EXPIRING_TABLES = [
  'sessions',
  'codes',
  'redeemed_codes',
  'access_tokens',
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
  }

  close(): void {
    this.#db.close();
  }

  // Users

  countUsers(): number {
    const row = this.#db.prepare('SELECT COUNT(*) AS count FROM users').get();
    return Number(row?.['count']);
  }

  createUser(draft: { name: string; picture?: string | undefined; isAdmin: boolean }): User {
    const user: User = {
      id: newUserId(),
      name: draft.name,
      isAdmin: draft.isAdmin,
      createdAt: this.#timestamp(),
    };
    if (draft.picture !== undefined) user.picture = draft.picture;
    this.#db
      .prepare('INSERT INTO users (id, name, picture, is_admin, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(user.id, user.name, user.picture ?? null, user.isAdmin ? 1 : 0, user.createdAt);
    return user;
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

  setAdmin(id: UserId, isAdmin: boolean): void {
    this.getUser(id);
    this.#db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(isAdmin ? 1 : 0, id);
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
    const client: Client = { id: newClientId(), ...draft, createdAt: this.#timestamp() };
    this.#db
      .prepare(
        `INSERT INTO clients (id, name, redirect_uris, secret_hash, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        client.id,
        client.name,
        JSON.stringify(client.redirectUris),
        client.secretHash,
        client.createdBy,
        client.createdAt,
      );
    return client;
  }

  findClient(id: string): Client | undefined {
    const row = this.#db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
    return row === undefined ? undefined : clientRowSchema.parse(row);
  }

  getClient(id: string): Client {
    const client = this.findClient(id);
    if (client === undefined) throw new NotFoundError(`No client with id ${id}`);
    return client;
  }

  listClients(): Client[] {
    return this.#db
      .prepare('SELECT * FROM clients ORDER BY name')
      .all()
      .map((row) => clientRowSchema.parse(row));
  }

  updateClient(id: ClientId, changes: { name: string; redirectUris: string[] }): void {
    this.getClient(id);
    this.#db
      .prepare('UPDATE clients SET name = ?, redirect_uris = ? WHERE id = ?')
      .run(changes.name, JSON.stringify(changes.redirectUris), id);
  }

  setClientSecretHash(id: ClientId, secretHash: string | null): void {
    this.getClient(id);
    this.#db.prepare('UPDATE clients SET secret_hash = ? WHERE id = ?').run(secretHash, id);
  }

  /** Deletes the client with its unredeemed codes and live access tokens. */
  deleteClient(id: ClientId): void {
    this.getClient(id);
    this.#db.prepare('DELETE FROM codes WHERE client_id = ?').run(id);
    this.#db.prepare('DELETE FROM access_tokens WHERE client_id = ?').run(id);
    this.#db.prepare('DELETE FROM clients WHERE id = ?').run(id);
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
   * 4.1.2), so the access token its first use issued is revoked. Redeemed
   * codes are remembered until that token would have expired anyway.
   */
  takeCode(code: string): CodeGrant | undefined {
    const codeHash = hashToken(code);
    const redeemed = this.#db
      .prepare('SELECT access_token_hash FROM redeemed_codes WHERE code_hash = ?')
      .get(codeHash);
    if (redeemed !== undefined) {
      this.#db
        .prepare('DELETE FROM access_tokens WHERE token_hash = ?')
        .run(redeemed['access_token_hash'] ?? null);
      return undefined;
    }
    const row = this.#db.prepare('DELETE FROM codes WHERE code_hash = ? RETURNING *').get(codeHash);
    if (row === undefined) return undefined;
    const expiresAt = Number(row['expires_at']);
    this.#db
      .prepare('INSERT INTO redeemed_codes (code_hash, expires_at) VALUES (?, ?)')
      .run(codeHash, expiresAt + ACCESS_TOKEN_LIFETIME_MS);
    if (expiresAt <= this.#now()) return undefined;
    return codeRowSchema.parse(row);
  }

  // Access tokens

  /** Issues an access token for a redeemed `code`, which a reuse of the code revokes. */
  createAccessToken(grant: TokenGrant, code: string): string {
    this.#deleteExpired();
    const token = randomToken();
    this.#db
      .prepare('UPDATE redeemed_codes SET access_token_hash = ? WHERE code_hash = ?')
      .run(hashToken(token), hashToken(code));
    this.#db
      .prepare(
        `INSERT INTO access_tokens (token_hash, client_id, user_id, scopes, expires_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        hashToken(token),
        grant.clientId,
        grant.userId,
        JSON.stringify(grant.scopes),
        this.#now() + ACCESS_TOKEN_LIFETIME_MS,
      );
    return token;
  }

  findAccessToken(token: string): TokenGrant | undefined {
    const row = this.#db
      .prepare('SELECT * FROM access_tokens WHERE token_hash = ? AND expires_at > ?')
      .get(hashToken(token), this.#now());
    return row === undefined ? undefined : tokenRowSchema.parse(row);
  }

  // Email sends

  /** Remembers that an email link was sent to `email` at the request of `ip`. */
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
