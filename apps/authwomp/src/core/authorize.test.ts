import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseAuthorizationRequest } from './authorize.ts';
import type { Client } from './client.ts';
import { OAuthError } from './errors.ts';
import type { ClientId, UserId } from './ids.ts';

const client: Client = {
  id: 'client-1' as ClientId,
  name: 'App',
  redirectUris: ['https://app.example/callback'],
  authentication: { kind: 'public' },
  mayAskFor: [],
  mayConnect: false,
  isPartOfWompLand: false,
  access: { kind: 'everyone' },
  createdBy: 'admin' as UserId,
  createdAt: '2026-01-01T00:00:00.000Z',
};
const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

function params(overrides: Record<string, string | null> = {}): URLSearchParams {
  const all: Record<string, string | null> = {
    client_id: client.id,
    redirect_uri: 'https://app.example/callback',
    response_type: 'code',
    scope: 'openid profile email',
    state: 'xyz',
    nonce: 'n-1',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...overrides,
  };
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(all)) if (value !== null) search.set(name, value);
  return search;
}

function errorOf(search: URLSearchParams, known: Client | 'unknown' = client): OAuthError {
  try {
    parseAuthorizationRequest(search, known === 'unknown' ? undefined : known);
  } catch (error) {
    assert.ok(error instanceof OAuthError);
    return error;
  }
  assert.fail('expected an OAuthError');
}

describe('parseAuthorizationRequest', () => {
  it('accepts a complete request', () => {
    assert.deepEqual(parseAuthorizationRequest(params(), client), {
      client,
      redirectUri: 'https://app.example/callback',
      scopes: ['openid', 'profile', 'email'],
      wompScopes: [],
      connects: false,
      state: 'xyz',
      nonce: 'n-1',
      codeChallenge: challenge,
      silent: false,
    });
  });

  it('is silent for prompt=none only', () => {
    const silentFor = (prompt: string) =>
      parseAuthorizationRequest(params({ prompt }), client).silent;
    assert.equal(silentFor('none'), true);
    assert.equal(silentFor('login'), false);
    assert.equal(silentFor('consent'), false);
    assert.equal(silentFor('select_account'), false);
    assert.equal(silentFor('unknown'), false);
  });

  it('repeats an unknown client id only when it is an address an admin can add', () => {
    const answerTo = (client_id: string) => errorOf(params({ client_id }), 'unknown').message;
    const address = 'https://agent.example/client.json';
    assert.ok(answerTo(address).endsWith(address));
    assert.equal(answerTo('notice: your account is locked, call us'), 'Unknown client.');
    assert.equal(answerTo('https://agent.example/your account is locked'), 'Unknown client.');
  });

  it('leaves out state and nonce when the client sent none', () => {
    const request = parseAuthorizationRequest(params({ state: null, nonce: null }), client);
    assert.equal('state' in request, false);
    assert.equal('nonce' in request, false);
  });

  it('ignores scopes it does not know', () => {
    const request = parseAuthorizationRequest(
      params({ scope: 'email openid offline_access' }),
      client,
    );
    assert.deepEqual(request.scopes, ['openid', 'email']);
  });

  describe('never redirects', () => {
    it('for an unknown client', () => {
      const error = errorOf(params(), 'unknown');
      assert.equal(error.code, 'invalid_request');
      assert.equal(error.redirectable, false);
    });

    it('for a missing client_id', () => {
      assert.equal(errorOf(params({ client_id: null }), 'unknown').redirectable, false);
    });

    it('for a redirect_uri that is not registered', () => {
      const error = errorOf(params({ redirect_uri: 'https://evil.example/callback' }));
      assert.equal(error.redirectable, false);
    });

    it('for a redirect_uri that only starts like a registered one', () => {
      const error = errorOf(params({ redirect_uri: 'https://app.example/callback/../evil' }));
      assert.equal(error.redirectable, false);
    });

    it('for a missing redirect_uri', () => {
      assert.equal(errorOf(params({ redirect_uri: null })).redirectable, false);
    });

    it('for a repeated redirect_uri', () => {
      const search = params();
      search.append('redirect_uri', 'https://app.example/callback');
      assert.equal(errorOf(search).redirectable, false);
    });
  });

  describe('redirects back with an error', () => {
    const cases: [string, Record<string, string | null>, string][] = [
      ['a missing response_type', { response_type: null }, 'unsupported_response_type'],
      ['the implicit flow', { response_type: 'id_token' }, 'unsupported_response_type'],
      ['a request without the openid scope', { scope: 'profile email' }, 'invalid_scope'],
      ['a missing scope', { scope: null }, 'invalid_scope'],
      ['a missing code_challenge', { code_challenge: null }, 'invalid_request'],
      ['a malformed code_challenge', { code_challenge: 'short' }, 'invalid_request'],
      ['a missing code_challenge_method', { code_challenge_method: null }, 'invalid_request'],
      ['the plain PKCE method', { code_challenge_method: 'plain' }, 'invalid_request'],
      ['prompt=none with another value', { prompt: 'none login' }, 'invalid_request'],
      ['prompt=none named twice', { prompt: 'none none' }, 'invalid_request'],
    ];
    for (const [name, overrides, code] of cases) {
      it(`for ${name}`, () => {
        const error = errorOf(params(overrides));
        assert.equal(error.code, code);
        assert.equal(error.redirectable, true);
      });
    }

    it('for a repeated parameter', () => {
      const search = params();
      search.append('scope', 'openid');
      const error = errorOf(search);
      assert.equal(error.code, 'invalid_request');
      assert.equal(error.redirectable, true);
    });
  });
});
