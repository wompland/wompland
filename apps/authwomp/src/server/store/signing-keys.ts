import type { ScheduledKey } from '../../core/signing-key.ts';
import type { Database } from './database.ts';
import type { RsaJwk } from './rows.ts';
import { signingKeyRowSchema } from './rows.ts';

export interface StoredSigningKey extends ScheduledKey {
  /** The whole key, or only its public half once another key has taken over. */
  jwk: RsaJwk;
}

/** The keys that sign tokens, with those that did before. */
export class SigningKeyStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  list(): StoredSigningKey[] {
    return this.#db
      .prepare('SELECT * FROM signing_keys')
      .all()
      .map((row) => signingKeyRowSchema.parse(row));
  }

  add(key: StoredSigningKey): void {
    this.#db
      .prepare(
        'INSERT INTO signing_keys (kid, private_jwk, created_at, signs_from) VALUES (?, ?, ?, ?)',
      )
      .run(key.kid, JSON.stringify(key.jwk), this.#db.timestamp(), key.signsFrom);
  }

  /**
   * Adds `key` and answers true, or answers false when a key that does not
   * sign yet is there already. One statement, so that two processes cannot
   * both add one.
   */
  addUnlessOneWaits(key: StoredSigningKey): boolean {
    const { changes } = this.#db
      .prepare(
        `INSERT INTO signing_keys (kid, private_jwk, created_at, signs_from)
         SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM signing_keys WHERE signs_from > ?)`,
      )
      .run(key.kid, JSON.stringify(key.jwk), this.#db.timestamp(), key.signsFrom, this.#db.now());
    return changes === 1;
  }

  /** Puts `jwk` in place of the stored one, to drop its private half. */
  replaceJwk(kid: string, jwk: RsaJwk): void {
    this.#db
      .prepare('UPDATE signing_keys SET private_jwk = ? WHERE kid = ?')
      .run(JSON.stringify(jwk), kid);
  }

  /** Deletes every key and starts again with `key`. */
  replaceAll(key: StoredSigningKey): void {
    this.#db.transaction(() => {
      this.#db.prepare('DELETE FROM signing_keys').run();
      this.add(key);
    });
  }
}
