import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadOidcConfig } from './config.ts';

const complete = {
  OIDC_ISSUER: 'https://auth.example/',
  OIDC_CLIENT_ID: 'client',
  OIDC_CLIENT_SECRET: 'secret',
  OIDC_ALLOWED_USERS: 'user-1, user-2',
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
    assert.deepEqual(config.allowedUsers, new Set(['user-1', 'user-2']));
  });

  it('lets any account in when the allowed users are *', () => {
    assert.equal(loadOidcConfig({ ...complete, OIDC_ALLOWED_USERS: '*' })?.allowedUsers, 'anyone');
  });

  it('names what is missing when only some variables are set', () => {
    assert.throws(
      () => loadOidcConfig({ ...complete, OIDC_ALLOWED_USERS: undefined }),
      /OIDC_ALLOWED_USERS/,
    );
  });

  it('refuses a short session secret', () => {
    assert.throws(() => loadOidcConfig({ ...complete, SESSION_SECRET: 'short' }), /32 characters/);
  });
});
