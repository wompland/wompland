import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { OidcSettings } from './config.ts';
import { addKey, keepNewestKey, publicHalf, withOwnSecrets } from './own-secrets.ts';

const settings: OidcSettings = {
  issuer: 'https://auth.example',
  clientId: 'https://river.example/auth/client.json',
  appUrl: 'https://river.example',
};

let folder: string;
let file: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'own-secrets-'));
  file = join(folder, 'sign-in.json');
});

afterEach(() => rmSync(folder, { recursive: true }));

const kids = () => withOwnSecrets(settings, file).clientKeys?.map(({ kid }) => kid) ?? [];

describe('the secrets a womp makes for itself', () => {
  it('are made once, and are the same after a restart', () => {
    const first = withOwnSecrets(settings, file);
    assert.ok(first.sessionSecret.length >= 32);
    assert.equal(first.clientKeys?.length, 1);
    assert.deepEqual(withOwnSecrets(settings, file), first);
  });

  it('are different for each womp', () => {
    const other = withOwnSecrets(settings, join(folder, 'other.json'));
    const mine = withOwnSecrets(settings, file);
    assert.notEqual(mine.sessionSecret, other.sessionSecret);
    assert.notEqual(mine.clientKeys?.[0]?.d, other.clientKeys?.[0]?.d);
  });

  it('can be read by nobody else', () => {
    withOwnSecrets(settings, file);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    addKey(file);
    assert.equal(statSync(file).mode & 0o777, 0o600);
  });

  it('give way to a session secret in the settings', () => {
    const sessionSecret = 'the session secret from the settings';
    assert.equal(withOwnSecrets({ ...settings, sessionSecret }, file).sessionSecret, sessionSecret);
  });

  it('are left alone when the file cannot be understood, and are not in the message', () => {
    writeFileSync(file, '{"sessionSecret": "abc"');
    assert.throws(
      () => withOwnSecrets(settings, file),
      ({ message }: Error) => /sign-in\.json/.test(message) && !message.includes('abc'),
    );
    assert.equal(readFileSync(file, 'utf8'), '{"sessionSecret": "abc"');
  });

  it('get a next key beside the old one, which can then be thrown away', () => {
    const [old] = kids();
    const { sessionSecret } = withOwnSecrets(settings, file);
    addKey(file);
    const [next, ...others] = kids();
    assert.notEqual(next, old);
    assert.deepEqual(others, [old]);
    keepNewestKey(file);
    assert.deepEqual(kids(), [next]);
    assert.equal(withOwnSecrets(settings, file).sessionSecret, sessionSecret);
  });

  it('show only the public half of a key', () => {
    const [key] = withOwnSecrets(settings, file).clientKeys ?? [];
    assert.ok(key);
    assert.deepEqual(Object.keys(publicHalf(key)).sort(), [
      'alg',
      'crv',
      'kid',
      'kty',
      'use',
      'x',
      'y',
    ]);
  });
});
