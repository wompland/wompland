import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { verifyPkce } from './pkce.ts';

// The example from RFC 7636, appendix B.
const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

describe('verifyPkce', () => {
  it('accepts the verifier that the challenge was made from', () => {
    assert.equal(verifyPkce(verifier, challenge), true);
  });

  it('refuses a different verifier', () => {
    assert.equal(verifyPkce(`${verifier.slice(0, -1)}A`, challenge), false);
  });

  it('refuses a missing verifier', () => {
    assert.equal(verifyPkce(undefined, challenge), false);
  });

  it('refuses the challenge itself sent as the verifier (the plain method)', () => {
    assert.equal(verifyPkce(challenge, challenge), false);
  });

  it('refuses a verifier shorter than 43 characters', () => {
    assert.equal(verifyPkce('short', challenge), false);
  });
});
