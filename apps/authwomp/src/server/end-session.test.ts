import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { Client } from '../core/client.ts';
import type { SignedIn, TestApp } from './testing.ts';
import { createTestApp, formHeaders, ISSUER, registerClient, signIn } from './testing.ts';

const SIGNED_OUT = 'https://app.example/signed-out';

let t: TestApp;
let client: Client;
let ada: SignedIn;

beforeEach(async () => {
  t = await createTestApp();
  client = registerClient(t, 'confidential');
  ada = signIn(t);
});

function idToken(claims: Record<string, unknown> = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return t.signingKeys.signIdToken({
    iss: ISSUER,
    sub: ada.user.id,
    aud: client.id,
    iat: now,
    exp: now + 3600,
    ...claims,
  });
}

async function endSession(params: Record<string, string>, cookie = ada.cookie): Promise<Response> {
  return t.app.request(`/end-session?${new URLSearchParams(params).toString()}`, {
    headers: { cookie },
  });
}

async function isSignedIn(cookie = ada.cookie): Promise<boolean> {
  return (await t.app.request('/account', { headers: { cookie } })).status === 200;
}

describe('end session', () => {
  it('is listed in discovery', async () => {
    const body = (await (await t.app.request('/.well-known/openid-configuration')).json()) as {
      end_session_endpoint: string;
    };
    assert.equal(body.end_session_endpoint, `${ISSUER}/end-session`);
  });

  it("signs out at once when the app's hint names the person, and goes back with the state", async () => {
    const response = await endSession({
      id_token_hint: await idToken(),
      post_logout_redirect_uri: SIGNED_OUT,
      state: 'xyz',
    });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), `${SIGNED_OUT}?state=xyz`);
    assert.equal(await isSignedIn(), false);
  });

  it('accepts a hint whose ID token has expired', async () => {
    const response = await endSession({
      id_token_hint: await idToken({ exp: Math.floor(Date.now() / 1000) - 86_400 }),
      post_logout_redirect_uri: SIGNED_OUT,
    });
    assert.equal(response.status, 302);
    assert.equal(await isSignedIn(), false);
  });

  it('asks first when there is no hint, and signs out when the person confirms', async () => {
    const asked = await endSession({ client_id: client.id, post_logout_redirect_uri: SIGNED_OUT });
    assert.equal(asked.status, 200);
    assert.match(await asked.text(), /Sign out of WompLand\?/);
    assert.equal(await isSignedIn(), true);

    const confirmed = await t.app.request('/end-session', {
      method: 'POST',
      headers: formHeaders(ada.cookie),
      body: new URLSearchParams({ client_id: client.id, post_logout_redirect_uri: SIGNED_OUT }),
    });
    assert.equal(confirmed.status, 302);
    assert.equal(confirmed.headers.get('location'), SIGNED_OUT);
    assert.equal(await isSignedIn(), false);
  });

  it('keeps the client a hint named when the person confirms', async () => {
    const grace = signIn(t, { name: 'Grace' });
    const asked = await endSession(
      { id_token_hint: await idToken(), post_logout_redirect_uri: SIGNED_OUT },
      grace.cookie,
    );
    const form = new URLSearchParams(
      [...(await asked.text()).matchAll(/name="([^"]+)" value="([^"]*)"/g)].map(
        ([, name, value]) => [name ?? '', value ?? ''],
      ),
    );
    const confirmed = await t.app.request('/end-session', {
      method: 'POST',
      headers: formHeaders(grace.cookie),
      body: form,
    });
    assert.equal(confirmed.headers.get('location'), SIGNED_OUT);
    assert.equal(await isSignedIn(grace.cookie), false);
  });

  it('asks first when the hint names someone else', async () => {
    const grace = signIn(t, { name: 'Grace' });
    const response = await endSession({ id_token_hint: await idToken({ sub: grace.user.id }) });
    assert.equal(response.status, 200);
    assert.equal(await isSignedIn(), true);
  });

  it('asks first when the hint was issued to another client', async () => {
    const response = await endSession({
      id_token_hint: await idToken({ aud: 'another-client' }),
      client_id: client.id,
    });
    assert.equal(response.status, 200);
    assert.equal(await isSignedIn(), true);
  });

  it('asks first when the hint is an access token, which womps receive from each other', async () => {
    const accessToken = await t.signingKeys.signAccessToken({
      iss: ISSUER,
      sub: ada.user.id,
      aud: client.id,
    });
    const response = await endSession({ id_token_hint: accessToken });
    assert.equal(response.status, 200);
    assert.equal(await isSignedIn(), true);
  });

  it('asks first when AuthWomp did not sign the hint', async () => {
    const [header, payload] = (await idToken()).split('.');
    const response = await endSession({ id_token_hint: `${header}.${payload}.forged` });
    assert.equal(response.status, 200);
    assert.equal(await isSignedIn(), true);
  });

  it("refuses to go back to a page outside the client's origins", async () => {
    const response = await endSession({
      id_token_hint: await idToken(),
      post_logout_redirect_uri: 'https://evil.example/',
    });
    assert.equal(response.status, 400);
    assert.equal(await isSignedIn(), true);
  });

  it('refuses a return page when no client is named', async () => {
    const response = await endSession({ post_logout_redirect_uri: SIGNED_OUT });
    assert.equal(response.status, 400);
  });

  it('goes to the sign-in page when the app names no return page', async () => {
    const response = await endSession({ id_token_hint: await idToken() });
    assert.equal(response.headers.get('location'), '/login');
    assert.equal(await isSignedIn(), false);
  });

  it('goes straight back when no one is signed in', async () => {
    const response = await endSession(
      { client_id: client.id, post_logout_redirect_uri: SIGNED_OUT },
      '',
    );
    assert.equal(response.headers.get('location'), SIGNED_OUT);
  });

  it('refuses a confirmation posted from another site', async () => {
    const response = await t.app.request('/end-session', {
      method: 'POST',
      headers: { ...formHeaders(ada.cookie), origin: 'https://evil.example' },
      body: new URLSearchParams({}),
    });
    assert.equal(response.status, 403);
    assert.equal(await isSignedIn(), true);
  });
});
