import type { Database } from './database.ts';

export interface StoredSigningKey {
  kid: string;
  privateJwk: string;
}

/** The key that signs ID tokens. */
export class SigningKeyStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  find(): StoredSigningKey | undefined {
    const row = this.#db
      .prepare('SELECT kid, private_jwk FROM signing_keys ORDER BY created_at DESC LIMIT 1')
      .get();
    if (row === undefined) return undefined;
    return { kid: String(row['kid']), privateJwk: String(row['private_jwk']) };
  }

  save(key: StoredSigningKey): void {
    this.#db
      .prepare('INSERT INTO signing_keys (kid, private_jwk, created_at) VALUES (?, ?, ?)')
      .run(key.kid, key.privateJwk, this.#db.timestamp());
  }
}
