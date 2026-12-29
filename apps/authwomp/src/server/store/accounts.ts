import type { Identity, Passkey, ProviderId, UpstreamProfile, User } from '../../core/account.ts';
import type { UserId } from '../../core/ids.ts';
import { newUserId } from '../../core/ids.ts';
import { NotFoundError } from '../errors.ts';
import type { Database } from './database.ts';
import { identityRowSchema, passkeyRowSchema, userRowSchema } from './rows.ts';

export interface UserDraft {
  name: string;
  picture?: string | undefined;
  isAdmin: boolean;
}

/** People, and the identities and passkeys they sign in with. */
export class AccountStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  count(): number {
    const row = this.#db.prepare('SELECT COUNT(*) AS count FROM users').get();
    return Number(row?.['count']);
  }

  /** Creates a user in the default group, with no way to sign in yet. */
  create(draft: UserDraft): User {
    const user: User = {
      id: newUserId(),
      name: draft.name,
      isAdmin: draft.isAdmin,
      createdAt: this.#db.timestamp(),
    };
    if (draft.picture !== undefined) user.picture = draft.picture;
    this.#db.transaction(() => this.#insertUser(user));
    return user;
  }

  /** Creates the user and the identity they signed up with together, so no account is left without a sign-in. */
  signUp(draft: UserDraft, profile: UpstreamProfile): User {
    return this.#db.transaction(() => {
      const user = this.create(draft);
      this.recordIdentity(user.id, profile);
      return user;
    });
  }

  /** Takes any text, such as an id that an app sent. */
  find(id: string): User | undefined {
    const row = this.#db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    return row === undefined ? undefined : userRowSchema.parse(row);
  }

  get(id: UserId): User {
    const user = this.find(id);
    if (user === undefined) throw new NotFoundError(`No user with id ${id}`);
    return user;
  }

  list(): User[] {
    return this.#db
      .prepare('SELECT * FROM users ORDER BY created_at, rowid')
      .all()
      .map((row) => userRowSchema.parse(row));
  }

  rename(id: UserId, name: string): void {
    this.get(id);
    this.#db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, id);
  }

  findByUsername(username: string): User | undefined {
    const row = this.#db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    return row === undefined ? undefined : userRowSchema.parse(row);
  }

  /** Gives the user this username and frees their old one. It must not be someone else's. */
  setUsername(id: UserId, username: string): void {
    this.get(id);
    this.#db.prepare('UPDATE users SET username = ? WHERE id = ?').run(username, id);
  }

  /** Makes `email` the user's primary email. It should be one of their verified ones; emailOf checks. */
  setPrimaryEmail(id: UserId, email: string): void {
    this.get(id);
    this.#db.prepare('UPDATE users SET primary_email = ? WHERE id = ?').run(email, id);
  }

  setAdmin(id: UserId, isAdmin: boolean): void {
    this.get(id);
    this.#db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(isAdmin ? 1 : 0, id);
  }

  /** Blocks the account. Blocking it again keeps the time it was first blocked. */
  block(id: UserId): void {
    this.get(id);
    this.#db
      .prepare('UPDATE users SET blocked_at = COALESCE(blocked_at, ?) WHERE id = ?')
      .run(this.#db.timestamp(), id);
  }

  unblock(id: UserId): void {
    this.get(id);
    this.#db.prepare('UPDATE users SET blocked_at = NULL WHERE id = ?').run(id);
  }

  /** Deletes the user with their identities, passkeys and group memberships. */
  delete(id: UserId): void {
    this.get(id);
    this.#db.transaction(() => {
      this.#db.prepare('DELETE FROM identities WHERE user_id = ?').run(id);
      this.#db.prepare('DELETE FROM passkeys WHERE user_id = ?').run(id);
      this.#db.prepare('DELETE FROM group_members WHERE user_id = ?').run(id);
      this.#db.prepare('DELETE FROM users WHERE id = ?').run(id);
    });
  }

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
    const now = this.#db.timestamp();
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
        this.#db.timestamp(),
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
}
