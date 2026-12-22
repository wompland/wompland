import { createHash, createPublicKey, timingSafeEqual } from 'node:crypto';
import { errors, jwtVerify } from 'jose';
import type { JWTPayload } from 'jose';
import { z } from 'zod';
import { hashToken } from './ids.ts';

/** The public half of a key that an app made for itself. It is always for ES256. */
export interface ClientKey {
  /** The key's thumbprint (RFC 7638), so that a name always means the same key. */
  kid: string;
  x: string;
  y: string;
}

/** How an app proves that it is itself. */
export type Authentication =
  /** It cannot, and signs people in with PKCE alone. */
  | { kind: 'public' }
  | { kind: 'secret'; hash: string }
  /** With any of these. Without one it cannot do anything yet. */
  | { kind: 'keys'; keys: ClientKey[] };

/** What a request to the token endpoint shows as proof. */
export type Proof =
  { kind: 'none' } | { kind: 'secret'; secret: string } | { kind: 'assertion'; assertion: string };

/** An assertion is made for one request, so a long one is a mistake that would only help a thief. */
const LONGEST_ASSERTION_SECONDS = 5 * 60;
/** How far the clock of an app may be off. */
const CLOCK_TOLERANCE_SECONDS = 60;

/** Whether the app signed this statement about itself, for this server, just now (RFC 7523). */
export async function isSignedWith(
  { x, y }: ClientKey,
  assertion: string,
  { issuer, now, clientId }: { issuer: string; now: number; clientId: string },
): Promise<boolean> {
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(
      assertion,
      { kty: 'EC', crv: 'P-256', x, y },
      {
        algorithms: ['ES256'],
        issuer: clientId,
        subject: clientId,
        audience: issuer,
        requiredClaims: ['exp'],
        currentDate: new Date(now),
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
      },
    ));
  } catch (error) {
    if (!(error instanceof errors.JOSEError)) throw error;
    return false;
  }
  // One that is also for another server could have been passed on by that server.
  if (payload.aud !== issuer || payload.exp === undefined) return false;
  return payload.exp <= now / 1000 + LONGEST_ASSERTION_SECONDS + CLOCK_TOLERANCE_SECONDS;
}

const es256KeySchema = z.object({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: z.string(),
  y: z.string(),
  alg: z.literal('ES256').optional(),
  use: z.literal('sig').optional(),
});

/** Reads a JSON Web Key. Undefined for another kind of key. Throws when it is not on the curve. */
export function parseClientKey(jwk: unknown): ClientKey | undefined {
  const result = es256KeySchema.safeParse(jwk);
  if (!result.success) return undefined;
  const { kty, crv, x, y } = result.data;
  // Writes the numbers in the one usual way, so that one key cannot have two thumbprints.
  const key = createPublicKey({ key: { kty, crv, x, y }, format: 'jwk' }).export({ format: 'jwk' });
  const point = { x: String(key['x']), y: String(key['y']) };
  const canonical = JSON.stringify({ crv, kty, ...point });
  return { kid: createHash('sha256').update(canonical).digest('base64url'), ...point };
}

/** Whether `secret` is the one that was stored as `hash`. */
export function isSecret(secret: string, hash: string): boolean {
  const [given, stored] = [Buffer.from(hashToken(secret)), Buffer.from(hash)];
  return given.length === stored.length && timingSafeEqual(given, stored);
}
