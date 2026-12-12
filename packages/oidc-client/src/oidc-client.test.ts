import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { Hono } from 'hono';
import type { JWTPayload } from 'jose';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { OidcConfig } from './config.ts';
import type { OidcEnv } from './oidc-client.ts';
import { OidcClient } from './oidc-client.ts';

const ISSUER = 'https://auth.example';
const APP_URL = 'https://app.example';
const ADA = { sub: 'user-ada', name: 'Ada', email: 'ada@example.com' };

const config: OidcConfig = {
  issuer: ISSUER,
  clientId: 'app',
  clientSecret: 'app-secret',
  appUrl: APP_URL,
  sessionSecret: 'a session secret of at least 32 chars',
  allowedUsers: new Set([ADA.sub]),
};

/** AuthWomp as the client sees it: discovery, JWKS, and a token endpoint for one code. */
class FakeProvider {
  readonly keys = generateKeyPair('RS256');
  claims: JWTPayload = ADA;
  endSession = true;
  lastIdToken = '';
  codeChallenge = '';
  nonce = '';

  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
      return Response.json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/authorize`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/jwks`,
        ...(this.endSession ? { end_session_endpoint: `${ISSUER}/end-session` } : {}),
      });
    }
    if (url === `${ISSUER}/jwks`) {
      const jwk = await exportJWK((await this.keys).publicKey);
      return Response.json({ keys: [{ ...jwk, alg: 'RS256', kid: 'k1' }] });
    }
    if (url === `${ISSUER}/token`) return this.#token(new Headers(init?.headers), init?.body);
    return new Response('not found', { status: 404 });
  };

  async #token(headers: Headers, body: RequestInit['body']): Promise<Response> {
    const form = body instanceof URLSearchParams ? body : new URLSearchParams();
    const verifierHash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(form.get('code_verifier') ?? ''),
    );
    const challenge = new Uint8Array(verifierHash).toBase64({
      alphabet: 'base64url',
      omitPadding: true,
    });
    if (
      headers.get('authorization') !== `Basic ${btoa('app:app-secret')}` ||
      form.get('code') !== 'the-code' ||
      form.get('redirect_uri') !== `${APP_URL}/auth/callback` ||
      challenge !== this.codeChallenge
    ) {
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    const idToken = await new SignJWT({ ...this.claims, nonce: this.nonce })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(ISSUER)
      .setAudience('app')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign((await this.keys).privateKey);
    this.lastIdToken = idToken;
    return Response.json({ id_token: idToken, access_token: 'opaque', token_type: 'Bearer' });
  }
}

let provider: FakeProvider;
let now: Date;
let app: Hono<OidcEnv>;

beforeEach(() => {
  provider = new FakeProvider();
  now = new Date('2026-12-01T00:00:00Z');
  const client = new OidcClient({
    config,
    cookiePrefix: 'app',
    fetch: provider.fetch,
    now: () => now,
  });
  app = new Hono<OidcEnv>();
  app.route('/', client.routes);
  app.use('*', client.requireUser);
  app.get('/api/secret', (c) => c.json({ for: c.var.user.sub }));
  app.get('/', (c) => c.text('home'));
});

const PAGE = { accept: 'text/html' };

function cookiesFrom(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .filter((pair) => !pair?.endsWith('='))
    .join('; ');
}

/** Starts a sign-in and plays AuthWomp's part, as far as the redirect back to the callback. */
async function startSignIn(returnTo = '/') {
  const login = await app.request(`/auth/login?return_to=${encodeURIComponent(returnTo)}`);
  const authorize = new URL(login.headers.get('location') ?? '');
  provider.codeChallenge = authorize.searchParams.get('code_challenge') ?? '';
  provider.nonce = authorize.searchParams.get('nonce') ?? '';
  return {
    authorize,
    state: authorize.searchParams.get('state') ?? '',
    cookie: cookiesFrom(login),
  };
}

async function signIn(returnTo = '/') {
  const { state, cookie } = await startSignIn(returnTo);
  return app.request(`/auth/callback?code=the-code&state=${state}`, { headers: { cookie } });
}

describe('OidcClient', () => {
  it('sends a page request with no session to sign in, keeping where it was going', async () => {
    const response = await app.request('/?view=all', { headers: PAGE });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/auth/login?return_to=%2F%3Fview%3Dall');
  });

  it('answers an API request with no session 401', async () => {
    assert.equal((await app.request('/api/secret')).status, 401);
  });

  it('asks the provider for a code with PKCE, state and nonce', async () => {
    const { authorize } = await startSignIn();
    assert.equal(authorize.origin + authorize.pathname, `${ISSUER}/authorize`);
    const params = Object.fromEntries(authorize.searchParams);
    assert.equal(params.client_id, 'app');
    assert.equal(params.redirect_uri, `${APP_URL}/auth/callback`);
    assert.equal(params.scope, 'openid profile email');
    assert.equal(params.code_challenge_method, 'S256');
    assert.ok(params.state && params.nonce && params.code_challenge);
  });

  it('signs the person in and goes back to where they were going', async () => {
    const callback = await signIn('/#/pipes/1');
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get('location'), '/#/pipes/1');
    const cookie = cookiesFrom(callback);
    const me = await app.request('/auth/me', { headers: { cookie } });
    assert.deepEqual(await me.json(), ADA);
    const secret = await app.request('/api/secret', { headers: { cookie } });
    assert.deepEqual(await secret.json(), { for: ADA.sub });
  });

  it('marks its cookies HttpOnly, SameSite=Lax and Secure', async () => {
    const callback = await signIn();
    const session = callback.headers.getSetCookie().find((c) => c.startsWith('app_session='));
    assert.match(session ?? '', /HttpOnly/);
    assert.match(session ?? '', /SameSite=Lax/);
    assert.match(session ?? '', /Secure/);
  });

  it('refuses a callback whose state this browser did not start', async () => {
    const { cookie } = await startSignIn();
    const response = await app.request('/auth/callback?code=the-code&state=forged', {
      headers: { cookie },
    });
    assert.equal(response.status, 400);
    assert.equal(cookiesFrom(response), '');
  });

  it('refuses a callback with no sign-in cookie', async () => {
    const { state } = await startSignIn();
    const response = await app.request(`/auth/callback?code=the-code&state=${state}`);
    assert.equal(response.status, 400);
  });

  it('shows the error the provider sent back', async () => {
    const { state, cookie } = await startSignIn();
    const response = await app.request(`/auth/callback?error=access_denied&state=${state}`, {
      headers: { cookie },
    });
    assert.equal(response.status, 400);
    assert.match(await response.text(), /access_denied/);
  });

  it('refuses an ID token minted for another sign-in', async () => {
    const { state, cookie } = await startSignIn();
    provider.nonce = 'another nonce';
    const response = await app.request(`/auth/callback?code=the-code&state=${state}`, {
      headers: { cookie },
    });
    assert.equal(response.status, 502);
    assert.match(await response.text(), /Sign in again/);
    assert.equal(cookiesFrom(response), '');
  });

  it('offers to try again when the provider refuses the code', async () => {
    const { state, cookie } = await startSignIn();
    const response = await app.request(`/auth/callback?code=stale-code&state=${state}`, {
      headers: { cookie },
    });
    assert.equal(response.status, 502);
    assert.match(await response.text(), /Sign in again/);
  });

  it('turns away an account that is not on the list, naming its id', async () => {
    provider.claims = { sub: 'user-eve', name: 'Eve' };
    const cookie = cookiesFrom(await signIn());
    const response = await app.request('/api/secret', { headers: { cookie } });
    assert.equal(response.status, 403);
    assert.match(((await response.json()) as { error: string }).error, /user-eve/);
  });

  it('forgets a session after seven days', async () => {
    const cookie = cookiesFrom(await signIn());
    now = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000 + 1000);
    assert.equal((await app.request('/api/secret', { headers: { cookie } })).status, 401);
  });

  it('ignores a sign-in cookie passed off as a session', async () => {
    const login = await app.request('/auth/login');
    const signInCookie = cookiesFrom(login).replace('app_sign_in=', 'app_session=');
    const response = await app.request('/api/secret', { headers: { cookie: signInCookie } });
    assert.equal(response.status, 401);
  });

  it('signs out locally when the provider cannot be reached', async () => {
    const cookie = cookiesFrom(await signIn());
    const offline = new OidcClient({
      config,
      cookiePrefix: 'app',
      fetch: () => Promise.reject(new TypeError('fetch failed')),
    });
    const response = await offline.routes.request('/auth/logout', {
      method: 'POST',
      headers: { cookie, origin: APP_URL, 'content-type': 'application/x-www-form-urlencoded' },
    });
    assert.equal(response.headers.get('location'), '/auth/signed-out');
    assert.match(response.headers.getSetCookie().join(), /app_session=;/);
  });

  it('ignores a session cookie it did not seal', async () => {
    const response = await app.request('/api/secret', {
      headers: { cookie: 'app_session=forged' },
    });
    assert.equal(response.status, 401);
  });

  function signOut(cookie = '') {
    return app.request('/auth/logout', {
      method: 'POST',
      headers: { cookie, origin: APP_URL, 'content-type': 'application/x-www-form-urlencoded' },
    });
  }

  it('signs out here and at the provider, hinting with the ID token', async () => {
    const cookie = cookiesFrom(await signIn());
    const response = await signOut(cookie);
    assert.equal(response.status, 302);
    assert.match(response.headers.getSetCookie().join(), /app_session=;/);
    const endSession = new URL(response.headers.get('location') ?? '');
    assert.equal(endSession.origin + endSession.pathname, `${ISSUER}/end-session`);
    assert.deepEqual(Object.fromEntries(endSession.searchParams), {
      client_id: 'app',
      post_logout_redirect_uri: `${APP_URL}/auth/signed-out`,
      id_token_hint: provider.lastIdToken,
    });
  });

  it('signs out at the provider without a hint when the session has already ended', async () => {
    const response = await signOut();
    const endSession = new URL(response.headers.get('location') ?? '');
    assert.equal(endSession.searchParams.get('id_token_hint'), null);
    assert.equal(endSession.searchParams.get('client_id'), 'app');
  });

  it('goes to the signed-out page when the provider has no end-session endpoint', async () => {
    provider.endSession = false;
    const response = await signOut(cookiesFrom(await signIn()));
    assert.equal(response.headers.get('location'), '/auth/signed-out');
  });

  it('shows the signed-out page to anyone', async () => {
    const response = await app.request('/auth/signed-out', { headers: PAGE });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Sign in again/);
  });

  it('refuses a sign-out posted from another site', async () => {
    const response = await app.request('/auth/logout', {
      method: 'POST',
      headers: {
        origin: 'https://evil.example',
        'content-type': 'application/x-www-form-urlencoded',
      },
    });
    assert.equal(response.status, 403);
  });
});
