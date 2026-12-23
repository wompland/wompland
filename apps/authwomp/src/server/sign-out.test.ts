import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { Client } from '../core/client.ts';
import type { TestApp } from './testing.ts';
import {
  CLIENT_SECRET,
  createTestApp,
  formHeaders,
  PKCE_CHALLENGE,
  PKCE_VERIFIER,
  REDIRECT_URI,
  registerClient,
  signIn,
} from './testing.ts';

interface Tokens {
  access_token: string;
  refresh_token: string;
  id_token: string;
}

let t: TestApp;
let river: Client;
let tube: Client;
/** Two browsers where the same person signed in, one after the other. */
let laptop: string;
let phone: string;

beforeEach(async () => {
  t = await createTestApp();
  river = registerClient(t, 'confidential', { name: 'RiverWomp' });
  tube = registerClient(t, 'confidential', { name: 'TubeWomp' });
  const ada = signIn(t);
  laptop = ada.cookie;
  t.clock.advance(1000);
  phone = `authwomp_session=${t.store.sessions.create(ada.user.id)}`;
});

async function codeFor({ id }: Client, cookie: string): Promise<string> {
  const query = new URLSearchParams({
    client_id: id,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: 'openid',
    code_challenge: PKCE_CHALLENGE,
    code_challenge_method: 'S256',
  });
  const response = await t.app.request(`/authorize?${query.toString()}`, { headers: { cookie } });
  return new URL(response.headers.get('location') ?? '').searchParams.get('code') ?? assert.fail();
}

function requestTokens({ id }: Client, form: Record<string, string>) {
  return t.app.request('/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: id, client_secret: CLIENT_SECRET, ...form }),
  });
}

const redeem = (client: Client, code: string) =>
  requestTokens(client, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: PKCE_VERIFIER,
  });

async function signInTo(client: Client, cookie: string): Promise<Tokens> {
  return (await (await redeem(client, await codeFor(client, cookie))).json()) as Tokens;
}

/** Whether AuthWomp tells the womp that the person may go on using it. */
async function goesOn(client: Client, { refresh_token }: Tokens): Promise<boolean> {
  return (await requestTokens(client, { grant_type: 'refresh_token', refresh_token })).ok;
}

const signOut = (cookie: string) =>
  t.app.request('/logout', { method: 'POST', headers: formHeaders(cookie) });

describe('signing out of AuthWomp', () => {
  it('signs the person out of every womp they opened in that browser', async () => {
    const [atRiver, atTube] = [await signInTo(river, laptop), await signInTo(tube, laptop)];
    assert.ok((await goesOn(river, atRiver)) && (await goesOn(tube, atTube)));
    await signOut(laptop);
    assert.equal(await goesOn(river, atRiver), false);
    assert.equal(await goesOn(tube, atTube), false);
  });

  it('leaves their other browsers signed in', async () => {
    const onPhone = await signInTo(river, phone);
    await signInTo(river, laptop);
    await signOut(laptop);
    assert.ok(await goesOn(river, onPhone));
  });

  it('ends the access tokens too, also those from a later check', async () => {
    const first = await signInTo(river, laptop);
    const form = { grant_type: 'refresh_token', refresh_token: first.refresh_token };
    const later = (await (await requestTokens(river, form)).json()) as Tokens;
    await signOut(laptop);
    for (const { access_token } of [first, later]) {
      const headers = { authorization: `Bearer ${access_token}` };
      assert.equal((await t.app.request('/userinfo', { headers })).status, 401);
    }
  });

  it('ends a sign-in that a womp has not finished', async () => {
    const code = await codeFor(river, laptop);
    await signOut(laptop);
    assert.equal((await redeem(river, code)).status, 400);
  });

  it('reaches the other womps when the womp was opened with an earlier session', async () => {
    const [atRiver, atTube] = [await signInTo(river, laptop), await signInTo(tube, laptop)];
    const query = new URLSearchParams({
      id_token_hint: atRiver.id_token,
      post_logout_redirect_uri: REDIRECT_URI,
    });
    const response = await t.app.request(`/end-session?${query.toString()}`);
    assert.equal(response.headers.get('location'), REDIRECT_URI);
    assert.equal(await goesOn(tube, atTube), false);
  });

  it('happens too when the person signs out of one womp', async () => {
    const atTube = await signInTo(tube, laptop);
    const response = await t.app.request('/end-session', {
      method: 'POST',
      headers: formHeaders(laptop),
      body: new URLSearchParams({ client_id: river.id, post_logout_redirect_uri: REDIRECT_URI }),
    });
    assert.equal(response.status, 302);
    assert.equal(await goesOn(tube, atTube), false);
  });
});
