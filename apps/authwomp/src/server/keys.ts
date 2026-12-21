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

/** What a token is for. It keeps ID tokens and access tokens apart, since one key signs both (RFC 9068). */
type TokenType = 'JWT' | 'at+jwt';

/** The RS256 key that signs ID tokens and access tokens. `kid` lets a later rotation publish two keys at once. */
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

  signIdToken(claims: JWTPayload): Promise<string> {
    return this.#sign(claims, 'JWT');
  }

  signAccessToken(claims: JWTPayload): Promise<string> {
    return this.#sign(claims, 'at+jwt');
  }

  #sign(claims: JWTPayload, typ: TokenType): Promise<string> {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: ALGORITHM, kid: this.kid, typ })
      .sign(this.#privateKey);
  }

  /**
   * The claims of an ID token this key signed, even an expired one, or
   * undefined for anything else. An access token is refused, or a womp that
   * received one could sign its person out. Sign-out hints are often older than an ID
   * token's one-hour lifetime, so expiry is not checked.
   */
  async claimsOfOwnIdToken(token: string): Promise<JWTPayload | undefined> {
    try {
      const { protectedHeader } = await compactVerify(token, this.#publicKey, {
        algorithms: [ALGORITHM],
      });
      return protectedHeader.typ === 'JWT' ? decodeJwt(token) : undefined;
    } catch {
      return undefined;
    }
  }

  jwks(): { keys: JWK[] } {
    return { keys: [this.#publicJwk] };
  }
}
