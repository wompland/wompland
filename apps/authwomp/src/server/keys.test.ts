import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLocalJWKSet, jwtVerify } from 'jose';
import { SigningKey } from './keys.ts';
import { Store } from './store/store.ts';

describe('SigningKey', () => {
  it('signs tokens that verify against its published JWKS', async () => {
    const key = await SigningKey.loadOrCreate(new Store(':memory:'));
    const token = await key.signIdToken({ sub: 'user' });
    const { payload, protectedHeader } = await jwtVerify(token, createLocalJWKSet(key.jwks()));
    assert.equal(payload.sub, 'user');
    assert.equal(protectedHeader.alg, 'RS256');
    assert.equal(protectedHeader.kid, key.kid);
  });

  it('publishes no private key material', async () => {
    const key = await SigningKey.loadOrCreate(new Store(':memory:'));
    const [jwk] = key.jwks().keys;
    assert.deepEqual(Object.keys(jwk ?? {}).sort(), ['alg', 'e', 'kid', 'kty', 'n', 'use']);
  });

  it('loads the same key after a restart', async () => {
    const store = new Store(':memory:');
    const first = await SigningKey.loadOrCreate(store);
    const token = await first.signIdToken({ sub: 'user' });
    const second = await SigningKey.loadOrCreate(store);
    assert.equal(second.kid, first.kid);
    await jwtVerify(token, createLocalJWKSet(second.jwks()));
  });
});
