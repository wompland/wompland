import type { JWK, JWTPayload } from 'jose';
import {
  calculateJwkThumbprint,
  compactVerify,
  decodeJwt,
  exportJWK,
  generateKeyPair,
  importJWK,
  SignJWT,
} from 'jose';
import type { Store } from './store/store.ts';

const ALGORITHM = 'RS256';

/** The RS256 key that signs id tokens. `kid` lets a later rotation publish two keys at once. */
export class SigningKey {
  readonly kid: string;
  readonly #privateKey: CryptoKey;
  readonly #publicKey: CryptoKey;
  readonly #publicJwk: JWK;

  private constructor(kid: string, privateKey: CryptoKey, publicKey: CryptoKey, publicJwk: JWK) {
    this.kid = kid;
    this.#privateKey = privateKey;
    this.#publicKey = publicKey;
    this.#publicJwk = publicJwk;
  }

  /** Loads the stored key, creating and storing one on first start. */
  static async loadOrCreate(store: Store): Promise<SigningKey> {
    const stored = store.signingKeys.find();
    if (stored !== undefined)
      return SigningKey.#fromPrivateJwk(stored.kid, JSON.parse(stored.privateJwk) as JWK);
    const { privateKey } = await generateKeyPair(ALGORITHM, { extractable: true });
    const privateJwk = await exportJWK(privateKey);
    const kid = await calculateJwkThumbprint(privateJwk);
    store.signingKeys.save({ kid, privateJwk: JSON.stringify(privateJwk) });
    return SigningKey.#fromPrivateJwk(kid, privateJwk);
  }

  static async #fromPrivateJwk(kid: string, privateJwk: JWK): Promise<SigningKey> {
    const privateKey = (await importJWK(privateJwk, ALGORITHM)) as CryptoKey;
    const { kty, n, e } = privateJwk;
    const publicJwk = { kty, n, e, kid, alg: ALGORITHM, use: 'sig' } as JWK;
    const publicKey = (await importJWK(publicJwk, ALGORITHM)) as CryptoKey;
    return new SigningKey(kid, privateKey, publicKey, publicJwk);
  }

  sign(payload: JWTPayload): Promise<string> {
    return new SignJWT(payload)
      .setProtectedHeader({ alg: ALGORITHM, kid: this.kid, typ: 'JWT' })
      .sign(this.#privateKey);
  }

  /**
   * The claims of a token this key signed, even an expired one, or undefined
   * when the key did not sign it. Sign-out hints are often older than an ID
   * token's one-hour lifetime, so expiry is not checked.
   */
  async claimsOfOwnToken(token: string): Promise<JWTPayload | undefined> {
    try {
      await compactVerify(token, this.#publicKey, { algorithms: [ALGORITHM] });
      return decodeJwt(token);
    } catch {
      return undefined;
    }
  }

  jwks(): { keys: JWK[] } {
    return { keys: [this.#publicJwk] };
  }
}
