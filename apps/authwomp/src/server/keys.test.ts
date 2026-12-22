import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from 'jose';
import { KEY_LIFETIME_MS, KEY_OVERLAP_MS } from '../core/signing-key.ts';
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

describe('the yearly rotation', () => {
  it('starts within a day of the key being a year old', async () => {
    clock.advance(KEY_LIFETIME_MS - 1);
    await keys.rotateWhenDue();
    assert.equal(publishedKids().length, 1);
    clock.advance(1);
    await keys.rotateWhenDue();
    assert.equal(publishedKids().length, 2);
  });

  it('counts the year from when the key began to sign', async () => {
    await keys.rotate();
    clock.advance(KEY_LIFETIME_MS);
    await keys.rotateWhenDue();
    assert.equal(publishedKids().length, 1);
    clock.advance(KEY_OVERLAP_MS);
    await keys.rotateWhenDue();
    assert.equal(publishedKids().length, 2);
  });

  it('leaves a key alone when an admin has already started a rotation', async () => {
    clock.advance(KEY_LIFETIME_MS);
    await keys.rotate();
    const waiting = publishedKids();
    await keys.rotateWhenDue();
    assert.deepEqual(publishedKids(), waiting);
  });

  it('says once in the log that it started', async (test) => {
    const lines: string[] = [];
    test.mock.method(console, 'info', (line: string) => lines.push(line));
    await keys.rotateWhenDue();
    clock.advance(KEY_LIFETIME_MS);
    await keys.rotateWhenDue();
    await keys.rotateWhenDue();
    assert.equal(lines.length, 1);
    assert.match(lines[0] ?? '', /signs from 2027-01-02T00:00:00.000Z/);
  });
});

describe('a database file', () => {
  let folder: string;
  let path: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'authwomp-'));
    path = join(folder, 'authwomp.db');
  });

  afterEach(() => rmSync(folder, { recursive: true }));

  it('gets one rotation when two servers share it', async () => {
    const stores = [new Store(path, clock.now), new Store(path, clock.now)];
    const servers: SigningKeys[] = [];
    for (const { signingKeys } of stores) {
      servers.push(await SigningKeys.open(signingKeys, clock.now));
    }
    clock.advance(KEY_LIFETIME_MS);
    await Promise.all(servers.map((each) => each.rotateWhenDue()));
    assert.equal(servers[0]?.list().length, 2);
    for (const each of stores) each.close();
  });

  it('dates a key from before rotation existed by when it was made', async () => {
    const [stored] = store.signingKeys.list();
    const old = new DatabaseSync(path);
    old.exec(
      'CREATE TABLE signing_keys (kid TEXT PRIMARY KEY, private_jwk TEXT NOT NULL, created_at TEXT NOT NULL)',
    );
    old
      .prepare('INSERT INTO signing_keys VALUES (?, ?, ?)')
      .run(stored?.kid ?? '', JSON.stringify(stored?.jwk), new Date(clock.ms).toISOString());
    old.close();
    const upgraded = new Store(path, clock.now);
    const upgradedKeys = await SigningKeys.open(upgraded.signingKeys, clock.now);
    clock.advance(KEY_LIFETIME_MS - 1);
    await upgradedKeys.rotateWhenDue();
    assert.equal(upgradedKeys.list().length, 1);
    clock.advance(1);
    await upgradedKeys.rotateWhenDue();
    assert.equal(upgradedKeys.list().length, 2);
    upgraded.close();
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
