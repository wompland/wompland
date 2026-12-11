import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { SignedIn, TestApp } from './testing.ts';
import { createTestApp, formHeaders, ISSUER, signIn } from './testing.ts';

let t: TestApp;
let ada: SignedIn;

beforeEach(async () => {
  t = await createTestApp();
  ada = signIn(t, { name: 'ada.lovelace' });
});

function rename(name: string, cookie = ada.cookie): Promise<Response> {
  return Promise.resolve(
    t.app.request('/account/name', {
      method: 'POST',
      headers: formHeaders(cookie),
      body: new URLSearchParams({ name }).toString(),
    }),
  );
}

function storedName(): string {
  return t.store.getUser(ada.user.id).name;
}

describe('changing the display name', () => {
  it('saves the new name', async () => {
    const response = await rename('  Ada   Lovelace ');
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/account?notice=renamed');
    assert.equal(storedName(), 'Ada Lovelace');
  });

  it('keeps the old name when the new one is not valid', async () => {
    const response = await rename('   ');
    assert.equal(response.headers.get('location'), '/account?notice=bad-name');
    assert.equal(storedName(), 'ada.lovelace');
  });

  it('offers the current name on the account page', async () => {
    const page = await (
      await t.app.request('/account', { headers: { cookie: ada.cookie } })
    ).text();
    assert.ok(page.includes('action="/account/name"'));
    assert.ok(page.includes('value="ada.lovelace"'));
  });

  it('needs a session', async () => {
    const response = await rename('Mallory', '');
    assert.equal(response.status, 302);
    assert.match(response.headers.get('location') ?? '', /^\/login/);
    assert.equal(storedName(), 'ada.lovelace');
  });

  it('refuses a form posted from another site', async () => {
    const response = await t.app.request('/account/name', {
      method: 'POST',
      headers: { ...formHeaders(ada.cookie), origin: 'https://evil.example' },
      body: new URLSearchParams({ name: 'Mallory' }).toString(),
    });
    assert.equal(response.status, 403);
    assert.equal(storedName(), 'ada.lovelace');
  });
});

describe('discovery', () => {
  it('no longer lists preferred_username', async () => {
    const response = await t.app.request('/.well-known/openid-configuration');
    const config = (await response.json()) as { issuer: string; claims_supported: string[] };
    assert.equal(config.issuer, ISSUER);
    assert.equal(config.claims_supported.includes('preferred_username'), false);
  });
});
