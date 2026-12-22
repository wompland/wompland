import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { ClientPublicKey } from '@wompland/domain';
import type { JWK } from 'jose';
import { z } from 'zod';
import type { OidcConfig, OidcSettings } from './config.ts';

const clientKeySchema = z.object({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: z.string(),
  y: z.string(),
  /** The private half. */
  d: z.string(),
  kid: z.string(),
});

/** A key that a womp made for itself, as a JSON Web Key with its private half. */
export type ClientKey = z.infer<typeof clientKeySchema>;

const ownSecretsSchema = z.object({
  sessionSecret: z.string().min(32),
  /** The newest first. */
  clientKeys: z.array(clientKeySchema).min(1),
});
type OwnSecrets = z.infer<typeof ownSecretsSchema>;

/**
 * Adds the secrets that a womp makes for itself: its key, and a session secret when the settings
 * have none. They are made the first time and kept in `file`, which only the womp's own user can
 * read. Without that file, everyone has to sign in again and an admin has to approve a new key.
 */
export function withOwnSecrets(settings: OidcSettings, file: string): OidcConfig {
  if (!existsSync(file)) {
    write(file, { sessionSecret: randomBytes(32).toString('base64url'), clientKeys: [newKey()] });
  }
  return { ...read(file), ...settings };
}

/** Makes the next key. The womp publishes it beside the others from its next start. */
export function addKey(file: string): void {
  const secrets = read(file);
  write(file, { ...secrets, clientKeys: [newKey(), ...secrets.clientKeys] });
}

/** Throws away every key but the newest. The womp stops publishing them from its next start. */
export function keepNewestKey(file: string): void {
  const secrets = read(file);
  write(file, { ...secrets, clientKeys: secrets.clientKeys.slice(0, 1) });
}

/** What anyone may see of a key. */
export function publicHalf({ kty, crv, x, y, kid }: ClientKey): ClientPublicKey {
  return { kty, crv, x, y, kid, alg: 'ES256', use: 'sig' };
}

function newKey(): ClientKey {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const key = privateKey.export({ format: 'jwk' });
  return clientKeySchema.parse({ ...key, kid: thumbprint(key) });
}

/** The name of a key that follows from the key itself (RFC 7638). */
function thumbprint({ crv, kty, x, y }: JWK): string {
  return createHash('sha256').update(JSON.stringify({ crv, kty, x, y })).digest('base64url');
}

function read(file: string): OwnSecrets {
  const result = ownSecretsSchema.safeParse(parseJson(readFileSync(file, 'utf8')));
  // Says nothing of what is in the file, and leaves it for a person to look at.
  if (!result.success) throw new Error(`${file} does not hold a womp's own secrets`);
  return result.data;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Replaces the file as a whole, so that a crash leaves the old one or the new one. */
function write(file: string, secrets: OwnSecrets): void {
  const next = `${file}.next`;
  writeFileSync(next, `${JSON.stringify(secrets, null, 2)}\n`, { mode: 0o600 });
  renameSync(next, file);
}
