import type { WompScope } from '@wompland/domain';
import type { Scope } from '../../core/claims.ts';
import type { ClientId, UserId } from '../../core/ids.ts';
import { hashToken, randomToken } from '../../core/ids.ts';
import type { Database } from './database.ts';
import { codeRowSchema, refreshRowSchema, tokenRowSchema } from './rows.ts';
import type { Session } from './sessions.ts';

const MINUTE = 60_000;
export const CODE_LIFETIME_MS = MINUTE;
export const ACCESS_TOKEN_LIFETIME_MS = 60 * MINUTE;
/** How long an app can keep rechecking a sign-in before the person signs in again. */
export const REFRESH_TOKEN_LIFETIME_MS = 30 * 24 * 60 * MINUTE;

/** What an authorization code stands for, checked again when the code is redeemed. */
export interface CodeGrant {
  clientId: ClientId;
  userId: UserId;
  redirectUri: string;
  scopes: Scope[];
  /** See AuthorizationRequest. */
  wompScopes: WompScope[];
  /** Whether it starts a connection instead of a sign-in grant. */
  connects: boolean;
  nonce?: string;
  /** The MCP server that an agent asked for. Only an agent's code has it. */
  resource?: string;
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
  /** What the sign-in asked to do at other womps, whether or not the app may do it now. */
  wompScopes: WompScope[];
  authTime: number;
}

/** What apps may do for a person: authorization codes and the tokens they become. Only hashes are stored. */
export class GrantStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  createCode(grant: CodeGrant): string {
    this.#db.deleteExpired();
    const code = randomToken();
    this.#db
      .prepare(
        `INSERT INTO codes (code_hash, client_id, user_id, redirect_uri, scopes, nonce,
           code_challenge, auth_time, expires_at, womp_scopes, connects,
           resource)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        this.#db.now() + CODE_LIFETIME_MS,
        JSON.stringify(grant.wompScopes),
        grant.connects ? 1 : 0,
        grant.resource ?? null,
      );
    return code;
  }

  /**
   * Redeems a code: it is deleted whether or not it is still valid, so it
   * works at most once. A code presented again means it leaked (RFC 6749
   * 4.1.2), so every token its first use led to is revoked. Redeemed codes
   * are remembered until those tokens would have expired anyway.
   */
  redeemCode(code: string): RedeemedCode | undefined {
    const codeHash = hashToken(code);
    const redeemed = this.#db
      .prepare('SELECT 1 FROM redeemed_codes WHERE code_hash = ?')
      .get(codeHash);
    if (redeemed !== undefined) {
      this.#db.prepare('DELETE FROM access_tokens WHERE code_hash = ?').run(codeHash);
      this.#db.prepare('DELETE FROM refresh_tokens WHERE code_hash = ?').run(codeHash);
      this.#db.prepare('DELETE FROM connections WHERE code_hash = ?').run(codeHash);
      this.#db.prepare('DELETE FROM agent_grants WHERE code_hash = ?').run(codeHash);
      return undefined;
    }
    const row = this.#db.prepare('DELETE FROM codes WHERE code_hash = ? RETURNING *').get(codeHash);
    if (row === undefined) return undefined;
    const expiresAt = Number(row['expires_at']);
    this.#db
      .prepare('INSERT INTO redeemed_codes (code_hash, expires_at) VALUES (?, ?)')
      .run(codeHash, expiresAt + REFRESH_TOKEN_LIFETIME_MS);
    if (expiresAt <= this.#db.now()) return undefined;
    return { ...codeRowSchema.parse(row), codeHash };
  }

  /**
   * Ends what apps got from one sign-in to AuthWomp, so that they stop letting the person in.
   * The time of that sign-in tells it from the person's other browsers.
   */
  revokeSignIn({ userId, authTime }: Session): void {
    const signIn = 'user_id = ? AND auth_time = ?';
    for (const statement of [
      `DELETE FROM codes WHERE ${signIn}`,
      `DELETE FROM access_tokens WHERE code_hash IN
         (SELECT code_hash FROM refresh_tokens WHERE ${signIn})`,
      `DELETE FROM refresh_tokens WHERE ${signIn}`,
    ]) {
      this.#db.prepare(statement).run(userId, authTime);
    }
  }

  /** Revokes every code and token the user holds, for every app. */
  revokeAllFor(userId: UserId): void {
    for (const table of ['codes', 'access_tokens', 'refresh_tokens']) {
      this.#db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId);
    }
  }

  createAccessToken(grant: TokenGrant): string {
    this.#db.deleteExpired();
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
        this.#db.now() + ACCESS_TOKEN_LIFETIME_MS,
        grant.codeHash,
      );
    return token;
  }

  findAccessToken(token: string): TokenGrant | undefined {
    const row = this.#db
      .prepare('SELECT * FROM access_tokens WHERE token_hash = ? AND expires_at > ?')
      .get(hashToken(token), this.#db.now());
    return row === undefined ? undefined : tokenRowSchema.parse(row);
  }

  createRefreshToken(grant: RefreshGrant): string {
    this.#db.deleteExpired();
    const token = randomToken();
    this.#db
      .prepare(
        `INSERT INTO refresh_tokens (token_hash, client_id, user_id, scopes, auth_time, expires_at,
           code_hash, womp_scopes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        hashToken(token),
        grant.clientId,
        grant.userId,
        JSON.stringify(grant.scopes),
        grant.authTime,
        this.#db.now() + REFRESH_TOKEN_LIFETIME_MS,
        grant.codeHash,
        JSON.stringify(grant.wompScopes),
      );
    return token;
  }

  findRefreshToken(token: string): RefreshGrant | undefined {
    const row = this.#db
      .prepare('SELECT * FROM refresh_tokens WHERE token_hash = ? AND expires_at > ?')
      .get(hashToken(token), this.#db.now());
    return row === undefined ? undefined : refreshRowSchema.parse(row);
  }
}
