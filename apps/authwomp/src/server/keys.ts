import { log } from '@wompland/telemetry';
import type { JWK, JWTPayload } from 'jose';
import {
  calculateJwkThumbprint,
  compactVerify,
  decodeJwt,
  exportJWK,
  generateKeyPair,
  importJWK,
  jwtVerify,
  SignJWT,
} from 'jose';
import type { SigningKeyStatus } from '../core/signing-key.ts';
import { isRotationDue, KEY_OVERLAP_MS, statusOfKeys } from '../core/signing-key.ts';
import type { RsaJwk } from './store/rows.ts';
import { rsaJwkSchema } from './store/rows.ts';
import type { SigningKeyStore, StoredSigningKey } from './store/signing-keys.ts';

const ALGORITHM = 'RS256';

/** What a token is for. It keeps ID tokens and access tokens apart, since one key signs both (RFC 9068). */
type TokenType = 'JWT' | 'at+jwt';

/** The RS256 keys that sign ID tokens and access tokens. One signs at a time, and tokens name theirs by `kid`. */
export class SigningKeys {
  readonly #store: SigningKeyStore;
  readonly #now: () => number;

  private constructor(store: SigningKeyStore, now: () => number) {
    this.#store = store;
    this.#now = now;
  }

  /** Uses the stored keys, creating the first one on first start. */
  static async open(store: SigningKeyStore, now: () => number): Promise<SigningKeys> {
    if (store.list().length === 0) store.add(await newKey(now()));
    return new SigningKeys(store, now);
  }

  signIdToken(claims: JWTPayload): Promise<string> {
    return this.#sign(claims, 'JWT');
  }

  signAccessToken(claims: JWTPayload): Promise<string> {
    return this.#sign(claims, 'at+jwt');
  }

  /** The published keys, without their private halves. */
  jwks(): { keys: JWK[] } {
    const published = this.list().filter(({ state }) => state !== 'retired');
    return {
      keys: published.map(({ kid, jwk }) => ({
        ...publicHalf(jwk),
        kid,
        alg: ALGORITHM,
        use: 'sig',
      })),
    };
  }

  /** Every key, oldest first. */
  list(): SigningKeyStatus<StoredSigningKey>[] {
    return statusOfKeys(this.#store.list(), this.#now());
  }

  /** Publishes a new key that takes over in a day. Does nothing while one is already waiting. */
  async rotate(): Promise<void> {
    const key = await newKey(this.#now() + KEY_OVERLAP_MS);
    if (this.#store.addUnlessOneWaits(key)) logRotation(key);
  }

  /** Rotates a key that has signed for a year, so that nobody has to remember to. */
  async rotateWhenDue(): Promise<void> {
    if (isRotationDue(this.#store.list(), this.#now())) await this.rotate();
  }

  /**
   * Deletes every key and signs with a new one at once, for when a key has
   * leaked. All of them go, because they were stored together.
   */
  async replaceNow(): Promise<void> {
    this.#store.replaceAll(await newKey(this.#now()));
  }

  /**
   * The claims of an ID token one of these keys signed, even an expired one, or
   * undefined for anything else. An access token is refused, or a womp that
   * received one could sign its person out. Sign-out hints are often older than an ID
   * token's one-hour lifetime, so expiry is not checked.
   */
  async claimsOfOwnIdToken(token: string): Promise<JWTPayload | undefined> {
    try {
      const { protectedHeader } = await compactVerify(token, (header) => this.#keyFor(header.kid), {
        algorithms: [ALGORITHM],
      });
      return protectedHeader.typ === 'JWT' ? decodeJwt(token) : undefined;
    } catch {
      return undefined;
    }
  }

  /** The claims of an access token for AuthWomp itself, or undefined for anything else. */
  async claimsOfOwnAccessToken(token: string, issuer: string): Promise<JWTPayload | undefined> {
    try {
      const { payload } = await jwtVerify(token, (header) => this.#keyFor(header.kid), {
        algorithms: [ALGORITHM],
        typ: 'at+jwt',
        issuer,
        audience: issuer,
        requiredClaims: ['exp', 'sub', 'scope'],
        currentDate: new Date(this.#now()),
      });
      return payload;
    } catch {
      return undefined;
    }
  }

  async #keyFor(kid: string | undefined) {
    const key = this.#store.list().find((stored) => stored.kid === kid);
    if (key === undefined) throw new Error('No key has this kid');
    return importJWK(publicHalf(key.jwk), ALGORITHM);
  }

  async #sign(claims: JWTPayload, typ: TokenType): Promise<string> {
    this.#forgetOldPrivateHalves();
    const active = this.list().find(({ state }) => state === 'active');
    if (active === undefined) throw new Error('No signing key is active');
    return new SignJWT(claims)
      .setProtectedHeader({ alg: ALGORITHM, kid: active.kid, typ })
      .sign(await importJWK(active.jwk, ALGORITHM));
  }

  /** A key that another replaced never signs again, so only its public half is kept. */
  #forgetOldPrivateHalves(): void {
    for (const { kid, jwk, state } of this.list()) {
      const isReplaced = state === 'retiring' || state === 'retired';
      if (isReplaced && jwk.d !== undefined) this.#store.replaceJwk(kid, publicHalf(jwk));
    }
  }
}

/** Says when a rollback is safe again: AuthWomp before 1.9.0 publishes only the newest key. */
function logRotation({ kid, signsFrom }: StoredSigningKey): void {
  const takesOver = new Date(signsFrom).toISOString();
  const isDone = new Date(signsFrom + KEY_OVERLAP_MS).toISOString();
  log.info(
    `Rotating the signing key: ${kid} signs from ${takesOver}. Do not roll back to AuthWomp before 1.9.0 until ${isDone}`,
  );
}

async function newKey(signsFrom: number): Promise<StoredSigningKey> {
  const { privateKey } = await generateKeyPair(ALGORITHM, { extractable: true });
  const jwk = rsaJwkSchema.parse(await exportJWK(privateKey));
  return { kid: await calculateJwkThumbprint(jwk), jwk, signsFrom };
}

function publicHalf({ kty, n, e }: RsaJwk): RsaJwk {
  return { kty, n, e };
}
