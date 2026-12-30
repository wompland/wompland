import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfig } from './config.ts';

const signIn = {
  OIDC_ISSUER: 'https://auth.example',
  OIDC_CLIENT_ID: 'tubewomp',
  OIDC_CLIENT_SECRET: 'secret',
  APP_URL: 'https://tube.example',
  SESSION_SECRET: 'x'.repeat(32),
};

describe('loadConfig', () => {
  it('refuses to start without sign-in, so a lost .env does not open the admin', () => {
    assert.throws(() => loadConfig({}), /TUBEWOMP_OPEN=1/);
  });

  it('starts open when TUBEWOMP_OPEN=1 says to', () => {
    assert.equal(loadConfig({ TUBEWOMP_OPEN: '1' }).signIn, undefined);
  });

  it('starts with sign-in when its settings are present', () => {
    assert.equal(loadConfig(signIn).signIn?.clientId, 'tubewomp');
  });

  it("takes RiverWomp's origin from RIVERWOMP_URL, which may be left empty", () => {
    const originFrom = (url: string) =>
      loadConfig({ ...signIn, RIVERWOMP_URL: url }).riverWompOrigin;
    assert.equal(originFrom('https://river.example/'), 'https://river.example');
    assert.equal(originFrom(''), undefined);
    assert.throws(() => originFrom('river.example'), /RIVERWOMP_URL/);
  });
});
