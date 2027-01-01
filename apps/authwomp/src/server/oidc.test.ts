import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { TestApp } from './testing.ts';
import { createTestApp, ISSUER } from './testing.ts';

let t: TestApp;

beforeEach(async () => {
  t = await createTestApp();
});

describe('discovery', () => {
  it('lists the endpoints and only what is implemented', async () => {
    const response = await t.app.request('/.well-known/openid-configuration');
    assert.equal(response.status, 200);
    const body = (await response.json()) as Record<string, unknown>;
    assert.equal(body['issuer'], ISSUER);
    assert.equal(body['authorization_endpoint'], `${ISSUER}/authorize`);
    assert.equal(body['token_endpoint'], `${ISSUER}/token`);
    assert.equal(body['userinfo_endpoint'], `${ISSUER}/userinfo`);
    assert.equal(body['jwks_uri'], `${ISSUER}/jwks`);
    assert.deepEqual(body['response_types_supported'], ['code']);
    assert.deepEqual(body['grant_types_supported'], [
      'authorization_code',
      'refresh_token',
      'client_credentials',
    ]);
    assert.deepEqual(body['code_challenge_methods_supported'], ['S256']);
    assert.deepEqual(body['prompt_values_supported'], ['none']);
    assert.deepEqual(body['scopes_supported'], [
      'openid',
      'profile',
      'email',
      'groups',
      'offline_access',
      'opmlwomp.titles.read',
      'opmlwomp.lists.read',
      'opmlwomp.lists.write',
      'opmlwomp.lists.share',
      'opmlwomp.shared-lists.read',
      'tubewomp.titles.read',
      'riverwomp.list-uses.read',
      'riverwomp.rivers.read',
      'riverwomp.rivers.write',
      'readerwomp.list-uses.read',
      'sitewomp.sites.read',
      'sitewomp.sites.write',
      'pinwomp.pins.read',
      'pinwomp.pins.write',
      'riverwomp.lists.notify',
      'authwomp.people.email',
    ]);
    assert.ok((body['claims_supported'] as string[]).includes('groups'));
    assert.deepEqual(body['id_token_signing_alg_values_supported'], ['RS256']);
    assert.deepEqual(body['token_endpoint_auth_methods_supported'], [
      'client_secret_basic',
      'client_secret_post',
      'private_key_jwt',
      'none',
    ]);
    assert.deepEqual(body['token_endpoint_auth_signing_alg_values_supported'], ['ES256']);
  });

  it('publishes the signing key', async () => {
    const response = await t.app.request('/jwks');
    const body = (await response.json()) as { keys: { kid: string }[] };
    assert.deepEqual(
      body.keys.map((key) => key.kid),
      t.signingKeys.list().map((key) => key.kid),
    );
  });
});
