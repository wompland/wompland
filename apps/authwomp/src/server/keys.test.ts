import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from 'jose';
import { KEY_OVERLAP_MS } from '../core/signing-key.ts';
import { SigningKeys } from './keys.ts';
import { Store } from './store/store.ts';
import { TestClock } from './testing.ts';

let store: Store;
let clock: TestClock;
let keys: SigningKeys;

beforeEach(async () => {
  clock = new TestClock();
  store = new Store(':memory:', clock.now);
  keys = await SigningKeys.open(store.signingKeys, clock.now);
});

function publishedKids(): (string | undefined)[] {
  return keys.jwks().keys.map(({ kid }) => kid);
}

async function signingKid(): Promise<string | undefined> {
  return decodeProtectedHeader(await keys.signIdToken({ sub: 'user' })).kid;
}

async function verifies(token: string): Promise<boolean> {
  return jwtVerify(token, createLocalJWKSet(keys.jwks())).then(
    () => true,
    () => false,
  );
}

function privateHalves(): number {
  return store.signingKeys.list().filter(({ jwk }) => jwk.d !== undefined).length;
}

describe('SigningKeys', () => {
  it('signs tokens that verify against the published JWKS', async () => {
    const token = await keys.signIdToken({ sub: 'user' });
    const { payload, protectedHeader } = await jwtVerify(token, createLocalJWKSet(keys.jwks()));
    assert.equal(payload.sub, 'user');
    assert.equal(protectedHeader.alg, 'RS256');
  });

  it('publishes no private key material', () => {
    const [jwk] = keys.jwks().keys;
    assert.deepEqual(Object.keys(jwk ?? {}).sort(), ['alg', 'e', 'kid', 'kty', 'n', 'use']);
  });

  it('uses the same key after a restart', async () => {
    const token = await keys.signIdToken({ sub: 'user' });
    keys = await SigningKeys.open(store.signingKeys, clock.now);
    assert.equal(await verifies(token), true);
    assert.equal(publishedKids().length, 1);
  });
});

describe('a planned rotation', () => {
  it('publishes the new key for a day before it signs', async () => {
    const [old] = publishedKids();
    await keys.rotate();
    const [, next] = publishedKids();
    assert.ok(next);
    clock.advance(KEY_OVERLAP_MS - 1);
    assert.equal(await signingKid(), old);
    clock.advance(1);
    assert.equal(await signingKid(), next);
  });

  it('keeps the old key published for a day after its last token', async () => {
    await keys.rotate();
    clock.advance(KEY_OVERLAP_MS - 1);
    const lastToken = await keys.signIdToken({ sub: 'user' });
    clock.advance(KEY_OVERLAP_MS);
    assert.equal(await verifies(lastToken), true);
    clock.advance(1);
    assert.equal(await verifies(lastToken), false);
    assert.equal(publishedKids().length, 1);
  });

  it('drops the old private half once the new key signs', async () => {
    await keys.rotate();
    clock.advance(KEY_OVERLAP_MS - 1);
    await signingKid();
    assert.equal(privateHalves(), 2);
    clock.advance(1);
    await signingKid();
    assert.equal(privateHalves(), 1);
  });

  it('still recognizes a sign-out hint from a retired key', async () => {
    const hint = await keys.signIdToken({ sub: 'user' });
    await keys.rotate();
    clock.advance(3 * KEY_OVERLAP_MS);
    await signingKid();
    assert.equal((await keys.claimsOfOwnIdToken(hint))?.sub, 'user');
  });

  it('makes one key however often it is asked', async () => {
    await Promise.all([keys.rotate(), keys.rotate()]);
    await keys.rotate();
    assert.equal(publishedKids().length, 2);
  });
});

describe('replacing a leaked key', () => {
  it('signs with a new key at once and forgets every other one', async () => {
    const hint = await keys.signIdToken({ sub: 'user' });
    await keys.rotate();
    const before = publishedKids();
    await keys.replaceNow();
    assert.equal(publishedKids().length, 1);
    assert.equal(before.includes(publishedKids()[0]), false);
    assert.equal(await signingKid(), publishedKids()[0]);
    assert.equal(await verifies(hint), false);
    assert.equal(await keys.claimsOfOwnIdToken(hint), undefined);
  });
});
