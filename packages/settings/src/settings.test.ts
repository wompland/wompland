import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { originIn, portIn, signInUnlessOpen } from './settings.ts';

describe('portIn', () => {
  it('reads PORT, and gives the own port of the womp without it', () => {
    assert.equal(portIn({ PORT: '9000' }, 8796), 9000);
    assert.equal(portIn({ PORT: '' }, 8796), 8796);
    assert.equal(portIn({}, 8796), 8796);
  });

  for (const PORT of ['x', '-1', '1.5', '65536']) {
    it(`refuses ${PORT}`, () => assert.throws(() => portIn({ PORT }, 8796), /PORT must be/));
  }
});

describe('originIn', () => {
  it('leaves out the path', () => {
    const env = { RIVERWOMP_URL: 'https://River.example:443/a/?b' };
    assert.equal(originIn(env, 'RIVERWOMP_URL'), 'https://river.example');
  });

  it('gives undefined for a variable that is missing or empty', () => {
    assert.equal(originIn({ APP_URL: '' }, 'APP_URL'), undefined);
    assert.equal(originIn({}, 'APP_URL'), undefined);
  });

  for (const APP_URL of ['app.example', 'ftp://app.example']) {
    it(`names the variable that is ${APP_URL}`, () =>
      assert.throws(() => originIn({ APP_URL }, 'APP_URL'), /APP_URL must be/));
  }
});

describe('signInUnlessOpen', () => {
  const open = { variable: 'PINWOMP_OPEN', lets: 'use the pins' };
  const APP_URL = 'https://pin.example';
  const OIDC_ISSUER = 'https://auth.example';

  it('refuses a womp that has no sign-in and is not open, so a lost .env does not open it', () => {
    const message = /PINWOMP_OPEN=1 to let anyone use the pins/;
    assert.throws(() => signInUnlessOpen({}, open), message);
    assert.throws(() => signInUnlessOpen({ APP_URL }, open), message);
  });

  it('turns sign-in off when the womp is open, also when it has an address', () => {
    assert.equal(signInUnlessOpen({ PINWOMP_OPEN: '1', APP_URL }, open), undefined);
  });

  it('keeps sign-in on when the womp is set to be open too', () => {
    const signIn = signInUnlessOpen({ PINWOMP_OPEN: '1', APP_URL, OIDC_ISSUER }, open);
    assert.equal(signIn?.issuer, OIDC_ISSUER);
  });

  it('refuses sign-in settings that are not complete', () => {
    assert.throws(() => signInUnlessOpen({ PINWOMP_OPEN: '1', OIDC_ISSUER }, open), /APP_URL/);
  });
});
