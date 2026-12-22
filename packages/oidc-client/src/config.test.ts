import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadOidcConfig } from './config.ts';

const complete = {
  OIDC_ISSUER: 'https://auth.example/',
  OIDC_CLIENT_ID: 'client',
  OIDC_CLIENT_SECRET: 'secret',
  APP_URL: 'https://app.example',
  SESSION_SECRET: 'x'.repeat(32),
};

describe('loadOidcConfig', () => {
  it('turns sign-in off when none of its variables are set', () => {
    assert.equal(loadOidcConfig({ PORT: '8787' }), undefined);
  });

  it('reads every setting, without trailing slashes', () => {
    const config = loadOidcConfig(complete);
    assert.equal(config?.issuer, 'https://auth.example');
    assert.equal(config.appUrl, 'https://app.example');
  });

  it('writes APP_URL the way a browser does, because redirect URIs are compared exactly', () => {
    const config = loadOidcConfig({ ...complete, APP_URL: 'https://App.example:443/' });
    assert.equal(config?.appUrl, 'https://app.example');
  });

  it('names what is missing when only some variables are set', () => {
    assert.throws(() => loadOidcConfig({ ...complete, APP_URL: undefined }), /APP_URL/);
  });

  it('needs only the two addresses, and then names the womp by its document', () => {
    const empty = { OIDC_CLIENT_ID: '', OIDC_CLIENT_SECRET: '', SESSION_SECRET: '' };
    assert.deepEqual(loadOidcConfig({ ...complete, ...empty }), {
      issuer: 'https://auth.example',
      clientId: 'https://app.example/auth/client.json',
      appUrl: 'https://app.example',
    });
  });

  it('refuses a short session secret', () => {
    assert.throws(() => loadOidcConfig({ ...complete, SESSION_SECRET: 'short' }), /32 characters/);
  });
});
