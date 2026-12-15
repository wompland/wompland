import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { JSONWebKeySet } from 'jose';
import { createLocalJWKSet, jwtVerify } from 'jose';
import type { Client } from '../core/client.ts';
import { ACCESS_TOKEN_LIFETIME_MS, CODE_LIFETIME_MS } from './store/grants.ts';
import type { SignedIn, TestApp } from './testing.ts';
import {
  CLIENT_SECRET,
  createTestApp,
  ISSUER,
  PKCE_CHALLENGE,
  PKCE_VERIFIER,
  REDIRECT_URI,
  registerClient,
  signIn,
} from './testing.ts';

let t: TestApp;
let client: Client;
let ada: SignedIn;

beforeEach(async () => {
  t = await createTestApp();
  client = registerClient(t, 'confidential');
  ada = signIn(t, { name: 'Ada Lovelace' });
  t.store.accounts.recordIdentity(ada.user.id, {
    provider: 'github',
    subject: '42',
    username: 'ada',
    verifiedEmails: ['ada@example.com'],
  });
});

function authorizeUrl(overrides: Record<string, string> = {}): string {
  const params = new URLSearchParams({
    client_id: client.id,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: 'openid profile email',
    state: 'state-1',
    nonce: 'nonce-1',
    code_challenge: PKCE_CHALLENGE,
    code_challenge_method: 'S256',
    ...overrides,
  });
  return `/authorize?${params.toString()}`;
}

async function authorize(url = authorizeUrl(), cookie = ada.cookie): Promise<Response> {
  return t.app.request(url, { headers: { cookie } });
}

async function codeFor(url = authorizeUrl()): Promise<string> {
  const response = await authorize(url);
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get('location') ?? '');
  assert.equal(location.origin + location.pathname, REDIRECT_URI);
  assert.equal(location.searchParams.get('state'), 'state-1');
  return location.searchParams.get('code') ?? assert.fail('no code');
}

function basic(id: string, secret: string): string {
  return `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;
}

async function redeem(
  code: string,
  form: Record<string, string> = {},
  authorization: string | null = basic(client.id, CLIENT_SECRET),
): Promise<Response> {
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
  };
  if (authorization !== null) headers['authorization'] = authorization;
  return t.app.request('/token', {
    method: 'POST',
    headers,
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: PKCE_VERIFIER,
      ...form,
    }),
  });
}

async function tokenError(response: Response): Promise<string> {
  const body = (await response.json()) as { error: string };
  return body.error;
}

async function jwks() {
  return createLocalJWKSet((await (await t.app.request('/jwks')).json()) as JSONWebKeySet);
}

describe('GET /authorize', () => {
  it('shows an error and never redirects for an unknown client', async () => {
    const response = await authorize(authorizeUrl({ client_id: 'nope' }));
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('location'), null);
  });

  it('shows an error and never redirects for an unregistered redirect_uri', async () => {
    const response = await authorize(authorizeUrl({ redirect_uri: 'https://evil.example/cb' }));
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('location'), null);
  });

  it('sends other errors back to the client with the state', async () => {
    const response = await authorize(authorizeUrl({ scope: 'profile' }));
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get('location') ?? '');
    assert.equal(location.origin + location.pathname, REDIRECT_URI);
    assert.equal(location.searchParams.get('error'), 'invalid_scope');
    assert.equal(location.searchParams.get('state'), 'state-1');
  });

  it('sends a visitor without a session to sign in first, and back here after', async () => {
    const url = authorizeUrl();
    const response = await t.app.request(url);
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get('location') ?? '', ISSUER);
    assert.equal(location.pathname, '/login');
    assert.equal(location.searchParams.get('return_to'), url);
  });
});

describe('the authorization code flow', () => {
  it('issues an id token that verifies against /jwks, and an access token for /userinfo', async () => {
    const response = await redeem(await codeFor());
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = (await response.json()) as Record<string, unknown>;
    assert.equal(body['token_type'], 'Bearer');
    assert.equal(body['expires_in'], 3600);

    const { payload } = await jwtVerify(String(body['id_token']), await jwks(), {
      issuer: ISSUER,
      audience: client.id,
      currentDate: new Date(t.clock.now()),
    });
    assert.equal(payload.sub, ada.user.id);
    assert.equal(payload['nonce'], 'nonce-1');
    assert.equal(payload.iat, t.clock.now() / 1000);
    assert.equal(payload.exp, t.clock.now() / 1000 + 3600);
    assert.equal(payload['auth_time'], t.clock.now() / 1000);
    assert.equal(payload['name'], 'Ada Lovelace');
    assert.equal(payload['preferred_username'], ada.user.username);
    assert.equal(payload['email'], 'ada@example.com');
    assert.equal(payload['email_verified'], true);

    const userinfo = await t.app.request('/userinfo', {
      headers: { authorization: `Bearer ${String(body['access_token'])}` },
    });
    assert.equal(userinfo.status, 200);
    assert.deepEqual(await userinfo.json(), {
      sub: ada.user.id,
      name: 'Ada Lovelace',
      preferred_username: ada.user.username,
      email: 'ada@example.com',
      email_verified: true,
    });
  });

  it('gives only the claims the scopes allow', async () => {
    const code = await codeFor(authorizeUrl({ scope: 'openid' }));
    const body = (await (await redeem(code)).json()) as { access_token: string };
    const userinfo = await t.app.request('/userinfo', {
      headers: { authorization: `Bearer ${body.access_token}` },
    });
    assert.deepEqual(await userinfo.json(), { sub: ada.user.id });
  });

  it("gives the names of the person's groups, sorted, for the groups scope", async () => {
    const beta = t.store.groups.create('Beta');
    const guest = t.store.groups.findByName('Guest') ?? assert.fail('no Guest group');
    t.store.groups.setFor(ada.user.id, [guest.id, beta.id]);
    const body = (await (
      await redeem(await codeFor(authorizeUrl({ scope: 'openid groups' })))
    ).json()) as { access_token: string; id_token: string; scope: string };
    assert.equal(body.scope, 'openid groups');
    const { payload } = await jwtVerify(body.id_token, await jwks(), {
      currentDate: new Date(t.clock.now()),
    });
    assert.deepEqual(payload['groups'], ['Beta', 'Guest']);
    const userinfo = await t.app.request('/userinfo', {
      headers: { authorization: `Bearer ${body.access_token}` },
    });
    assert.deepEqual(await userinfo.json(), { sub: ada.user.id, groups: ['Beta', 'Guest'] });
  });

  it('gives no groups claim without the groups scope, and ignores unknown scopes', async () => {
    t.store.groups.setFor(ada.user.id, [t.store.groups.create('Beta').id]);
    const code = await codeFor(authorizeUrl({ scope: 'openid profile nonsense' }));
    const body = (await (await redeem(code)).json()) as { access_token: string; scope: string };
    assert.equal(body.scope, 'openid profile');
    const userinfo = (await (
      await t.app.request('/userinfo', {
        headers: { authorization: `Bearer ${body.access_token}` },
      })
    ).json()) as Record<string, unknown>;
    assert.equal(userinfo['groups'], undefined);
  });

  it('rejects an id token whose exp has passed', async () => {
    const body = (await (await redeem(await codeFor())).json()) as { id_token: string };
    await assert.rejects(
      jwtVerify(body.id_token, await jwks(), {
        currentDate: new Date(t.clock.now() + 3601_000),
      }),
      { code: 'ERR_JWT_EXPIRED' },
    );
  });

  it('accepts the client secret in the form body', async () => {
    const response = await redeem(
      await codeFor(),
      { client_id: client.id, client_secret: CLIENT_SECRET },
      null,
    );
    assert.equal(response.status, 200);
  });

  it('accepts a public client with PKCE alone', async () => {
    client = registerClient(t, 'public');
    const response = await redeem(await codeFor(), { client_id: client.id }, null);
    assert.equal(response.status, 200);
  });

  it('counts tokens issued to each client and refusals by error', async () => {
    const code = await codeFor();
    assert.equal((await redeem(code)).status, 200);
    assert.equal((await redeem(code)).status, 400);
    assert.equal(await t.counted('authwomp.tokens', { result: 'issued', client_id: client.id }), 1);
    assert.equal(await t.counted('authwomp.tokens', { result: 'invalid_grant' }), 1);
  });

  it('refuses a wrong client secret', async () => {
    const response = await redeem(await codeFor(), {}, basic(client.id, 'wrong'));
    assert.equal(response.status, 401);
    assert.equal(await tokenError(response), 'invalid_client');
  });

  it('refuses Basic credentials that are not form-encoded', async () => {
    const response = await redeem(await codeFor(), {}, basic('%zz', CLIENT_SECRET));
    assert.equal(response.status, 401);
    assert.equal(await tokenError(response), 'invalid_client');
  });

  it('refuses a confidential client that sends no secret', async () => {
    const response = await redeem(await codeFor(), { client_id: client.id }, null);
    assert.equal(await tokenError(response), 'invalid_client');
  });

  it('refuses a code verifier that does not match the challenge', async () => {
    const response = await redeem(await codeFor(), { code_verifier: 'x'.repeat(43) });
    assert.equal(response.status, 400);
    assert.equal(await tokenError(response), 'invalid_grant');
  });

  it('refuses a request without a code verifier', async () => {
    const code = await codeFor();
    const response = await t.app.request('/token', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: basic(client.id, CLIENT_SECRET),
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
      }),
    });
    assert.equal(await tokenError(response), 'invalid_grant');
  });

  it('refuses a code the second time', async () => {
    const code = await codeFor();
    assert.equal((await redeem(code)).status, 200);
    const again = await redeem(code);
    assert.equal(again.status, 400);
    assert.equal(await tokenError(again), 'invalid_grant');
  });

  it('revokes the access token a code issued when the code is used again', async () => {
    const code = await codeFor();
    const first = (await (await redeem(code)).json()) as { access_token: string };
    assert.equal(await tokenError(await redeem(code)), 'invalid_grant');
    const response = await t.app.request('/userinfo', {
      headers: { authorization: `Bearer ${first.access_token}` },
    });
    assert.equal(response.status, 401);
  });

  it('refuses a code after 60 seconds', async () => {
    const code = await codeFor();
    t.clock.advance(CODE_LIFETIME_MS);
    assert.equal(await tokenError(await redeem(code)), 'invalid_grant');
  });

  it('refuses a redirect_uri other than the one the code was issued for', async () => {
    const response = await redeem(await codeFor(), { redirect_uri: 'https://app.example/other' });
    assert.equal(await tokenError(response), 'invalid_grant');
  });

  it('refuses a code issued to another client', async () => {
    const code = await codeFor();
    const other = registerClient(t, 'public');
    const response = await redeem(code, { client_id: other.id }, null);
    assert.equal(await tokenError(response), 'invalid_grant');
  });

  it('refuses grant types it does not support', async () => {
    const response = await redeem(await codeFor(), { grant_type: 'client_credentials' });
    assert.equal(await tokenError(response), 'unsupported_grant_type');
  });
});

describe('/userinfo', () => {
  it('refuses a request without a token', async () => {
    const response = await t.app.request('/userinfo');
    assert.equal(response.status, 401);
    assert.match(response.headers.get('www-authenticate') ?? '', /invalid_token/);
  });

  it('refuses an access token after an hour', async () => {
    const body = (await (await redeem(await codeFor())).json()) as { access_token: string };
    t.clock.advance(ACCESS_TOKEN_LIFETIME_MS);
    const response = await t.app.request('/userinfo', {
      method: 'POST',
      headers: { authorization: `Bearer ${body.access_token}` },
    });
    assert.equal(response.status, 401);
  });
});
