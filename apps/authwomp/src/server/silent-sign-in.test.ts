import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { Client } from '../core/client.ts';
import type { SignedIn, TestApp } from './testing.ts';
import { createTestApp, PKCE_CHALLENGE, REDIRECT_URI, registerClient, signIn } from './testing.ts';

let t: TestApp;
let client: Client;
let ada: SignedIn;

beforeEach(async () => {
  t = await createTestApp();
  client = registerClient(t, 'confidential');
  ada = signIn(t, { name: 'Ada Lovelace' });
});

function authorizeUrl(overrides: Record<string, string> = {}): string {
  const params = new URLSearchParams({
    client_id: client.id,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: 'openid profile',
    state: 'state-1',
    code_challenge: PKCE_CHALLENGE,
    code_challenge_method: 'S256',
    prompt: 'none',
    ...overrides,
  });
  return `/authorize?${params.toString()}`;
}

async function authorize(url = authorizeUrl(), cookie?: string): Promise<Response> {
  return t.app.request(url, cookie === undefined ? {} : { headers: { cookie } });
}

/** The answer a silent request sent back to the app. It must be a redirect there, never a page. */
async function answerOf(response: Response): Promise<URLSearchParams> {
  assert.equal(response.status, 302);
  assert.doesNotMatch(response.headers.get('content-type') ?? '', /text\/html/);
  assert.equal(await response.text(), '');
  const location = new URL(response.headers.get('location') ?? '');
  assert.equal(location.origin + location.pathname, REDIRECT_URI);
  assert.equal(location.searchParams.get('state'), 'state-1');
  return location.searchParams;
}

const counted = (result: string) =>
  t.counted('authwomp.silent_sign_ins', { result, client_id: client.id });

describe('GET /authorize with prompt=none', () => {
  it('gives a signed-in person a code without showing a page', async () => {
    const answer = await answerOf(await authorize(authorizeUrl(), ada.cookie));
    assert.ok(answer.get('code'));
    assert.equal(answer.get('error'), null);
    assert.equal(await counted('code'), 1);
  });

  it('answers login_required when no one is signed in', async () => {
    const answer = await answerOf(await authorize());
    assert.equal(answer.get('error'), 'login_required');
    assert.equal(answer.get('code'), null);
    assert.equal(await counted('login_required'), 1);
  });

  it('answers login_required for a session whose account is blocked', async () => {
    t.store.accounts.block(ada.user.id);
    const answer = await answerOf(await authorize(authorizeUrl(), ada.cookie));
    assert.equal(answer.get('error'), 'login_required');
  });

  it('answers interaction_required for an account that must be finished first', async () => {
    const newcomer = signIn(t, { username: null });
    const answer = await answerOf(await authorize(authorizeUrl(), newcomer.cookie));
    assert.equal(answer.get('error'), 'interaction_required');
    assert.equal(answer.get('code'), null);
    assert.equal(await counted('interaction_required'), 1);
  });

  it('answers access_denied, as without prompt=none, for someone who may not use the app', async () => {
    client = t.store.clients.create({
      name: 'Closed',
      redirectUris: [REDIRECT_URI],
      authentication: { kind: 'public' },
      mayAskFor: [],
      mayConnect: false,
      isPartOfWompLand: false,
      access: { kind: 'groups', groupIds: [] },
      createdBy: ada.user.id,
    });
    const answer = await answerOf(await authorize(authorizeUrl(), ada.cookie));
    assert.equal(answer.get('error'), 'access_denied');
    assert.equal(await counted('access_denied'), 1);
  });

  it('sends other request errors back as the normal flow does', async () => {
    const answer = await answerOf(
      await authorize(authorizeUrl({ code_challenge: 'short' }), ada.cookie),
    );
    assert.equal(answer.get('error'), 'invalid_request');
  });

  it('refuses prompt=none combined with another value with invalid_request', async () => {
    const answer = await answerOf(
      await authorize(authorizeUrl({ prompt: 'none login' }), ada.cookie),
    );
    assert.equal(answer.get('error'), 'invalid_request');
    assert.equal(answer.get('code'), null);
  });

  it('still shows an error page, and never redirects, for an unregistered redirect_uri', async () => {
    const response = await authorize(
      authorizeUrl({ redirect_uri: 'https://evil.example/cb' }),
      ada.cookie,
    );
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('location'), null);
  });

  it('still shows an error page, and never redirects, for an unknown client', async () => {
    const response = await authorize(authorizeUrl({ client_id: 'nope' }));
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('location'), null);
  });
});

describe('GET /authorize with other prompt values', () => {
  for (const prompt of ['login', 'consent', 'something-new']) {
    it(`treats prompt=${prompt} as a request without prompt`, async () => {
      const signedOut = await authorize(authorizeUrl({ prompt }));
      assert.equal(
        new URL(signedOut.headers.get('location') ?? '', 'https://x').pathname,
        '/login',
      );
      const signedIn = await authorize(authorizeUrl({ prompt }), ada.cookie);
      assert.ok(new URL(signedIn.headers.get('location') ?? '').searchParams.get('code'));
    });
  }

  it('is counted only for prompt=none', async () => {
    await authorize(authorizeUrl({ prompt: 'login' }), ada.cookie);
    assert.equal(await counted('code'), 0);
  });
});
