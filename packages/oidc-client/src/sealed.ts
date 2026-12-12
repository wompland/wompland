import type { JWTPayload } from 'jose';
import { EncryptJWT, jwtDecrypt } from 'jose';

/**
 * Seals small values into cookie-safe strings that only the holder of the
 * secret can read or forge, and that expire.
 */
export class Sealer {
  readonly #key: Promise<Uint8Array>;
  readonly #now: () => Date;

  constructor(secret: string, now: () => Date) {
    this.#key = crypto.subtle
      .digest('SHA-256', new TextEncoder().encode(secret))
      .then((digest) => new Uint8Array(digest));
    this.#now = now;
  }

  async seal(payload: JWTPayload, lifetimeSeconds: number): Promise<string> {
    const issuedAt = Math.floor(this.#now().getTime() / 1000);
    return new EncryptJWT(payload)
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + lifetimeSeconds)
      .encrypt(await this.#key);
  }

  /** The sealed payload, or undefined when the value is missing, forged, or expired. */
  async unseal(sealed: string | undefined): Promise<JWTPayload | undefined> {
    if (sealed === undefined) return undefined;
    try {
      const { payload } = await jwtDecrypt(sealed, await this.#key, {
        currentDate: this.#now(),
      });
      return payload;
    } catch {
      return undefined;
    }
  }
}
