import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { JWTPayload } from 'jose';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { Authentication, ClientKey, Proof } from './client-authentication.ts';
import { parseClientKey } from './client-authentication.ts';
import { authenticateClient } from './client.ts';
import { OAuthError } from './errors.ts';
import type { ClientId } from './ids.ts';
import { hashToken } from './ids.ts';

const ISSUER = 'https://auth.example';
const RIVER = 'https://river.example/auth/client.json' as ClientId;
const NOW = 1_800_000_000;

interface KeyPair {
  privateKey: CryptoKey;
  approved: ClientKey;
}

async function newKeyPair(): Promise<KeyPair> {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  return { privateKey, approved: parseClientKey(await exportJWK(publicKey)) ?? assert.fail() };
}

const CLAIMS = { iss: RIVER, sub: RIVER, aud: ISSUER, iat: NOW, exp: NOW + 60 };

async function sign({ privateKey }: KeyPair, claims: JWTPayload = CLAIMS): Promise<Proof> {
  const jwt = new SignJWT(claims).setProtectedHeader({ alg: 'ES256' });
  return { kind: 'assertion', assertion: await jwt.sign(privateKey) };
}

const check = (authentication: Authentication, proof: Proof) =>
  authenticateClient({ id: RIVER, authentication }, proof, { issuer: ISSUER, now: NOW * 1000 });

const refuses = (authentication: Authentication, proof: Proof) =>
  assert.rejects(
    check(authentication, proof),
    (error) => error instanceof OAuthError && error.code === 'invalid_client',
  );

const NO_PROOF: Proof = { kind: 'none' };
const secret = (value: string): Proof => ({ kind: 'secret', secret: value });

describe('an app with a secret', () => {
  const app: Authentication = { kind: 'secret', hash: hashToken('s3cret') };

  it('is known by its secret', () => check(app, secret('s3cret')));

  it('is refused with a wrong secret, a key or nothing', async () => {
    await refuses(app, secret('wrong'));
    await refuses(app, NO_PROOF);
    await refuses(app, await sign(await newKeyPair()));
  });
});

describe('a public app', () => {
  it('shows nothing, and is refused when it does', async () => {
    await check({ kind: 'public' }, NO_PROOF);
    await refuses({ kind: 'public' }, secret('anything'));
    await refuses({ kind: 'public' }, await sign(await newKeyPair()));
  });
});

describe('an app with keys', () => {
  let current: KeyPair;
  let next: KeyPair;
  let app: Authentication;

  beforeEach(async () => {
    [current, next] = await Promise.all([newKeyPair(), newKeyPair()]);
    app = { kind: 'keys', keys: [current.approved, next.approved] };
  });

  it('is known by what any of them signed', async () => {
    await check(app, await sign(current));
    await check(app, await sign(next));
  });

  it('is refused with another key, a secret or nothing', async () => {
    await refuses(app, await sign(await newKeyPair()));
    await refuses(app, secret(''));
    await refuses(app, NO_PROOF);
  });

  it('is refused with anything while it has no key', async () => {
    const none: Authentication = { kind: 'keys', keys: [] };
    await refuses(none, await sign(current));
    await refuses(none, secret(''));
    await refuses(none, NO_PROOF);
  });

  const statements: [string, JWTPayload][] = [
    ['for another app', { ...CLAIMS, sub: 'other' }],
    ['by another app', { ...CLAIMS, iss: 'other' }],
    ['for another server', { ...CLAIMS, aud: 'https://evil.example' }],
    ['for this server and another', { ...CLAIMS, aud: [ISSUER, 'https://evil.example'] }],
    ['that is over', { ...CLAIMS, exp: NOW - 61 }],
    ['that lasts for hours', { ...CLAIMS, exp: NOW + 3600 }],
    ['that never ends', { iss: RIVER, sub: RIVER, aud: ISSUER }],
  ];
  for (const [what, claims] of statements) {
    it(`is refused with a statement ${what}`, async () =>
      refuses(app, await sign(current, claims)));
  }

  it('is refused with a statement that nobody signed', async () => {
    const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString('base64url');
    const unsigned = `${encode({ alg: 'none' })}.${encode(CLAIMS)}.`;
    await refuses(app, { kind: 'assertion', assertion: unsigned });
    await refuses(app, { kind: 'assertion', assertion: 'nonsense' });
  });

  it('is refused when the public half is used as a shared secret', async () => {
    const jwt = new SignJWT(CLAIMS).setProtectedHeader({ alg: 'HS256' });
    const assertion = await jwt.sign(Buffer.from(current.approved.x, 'base64url'));
    await refuses(app, { kind: 'assertion', assertion });
  });
});
