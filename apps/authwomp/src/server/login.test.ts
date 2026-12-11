import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { UpstreamProfile } from '../core/account.ts';
import type { TestApp } from './testing.ts';
import {
  createTestApp,
  FakeProvider,
  formHeaders,
  ISSUER,
  sessionCookieOf,
  signIn,
} from './testing.ts';

let t: TestApp;
let github: FakeProvider;

beforeEach(async () => {
  github = new FakeProvider();
  t = await createTestApp({ providers: [github] });
});

const ada: UpstreamProfile = {
  provider: 'github',
  subject: '1',
  name: 'Ada Lovelace',
  username: 'ada',
  verifiedEmails: ['ada@example.com'],
};

/** Starts a sign-in at `path` and returns the state the sign-in service is sent. */
async function start(path: string, form: Record<string, string> = {}, cookie?: string) {
  const response = await t.app.request(path, {
    method: 'POST',
    headers: formHeaders(cookie),
    body: new URLSearchParams(form),
  });
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get('location') ?? '');
  assert.equal(location.origin, 'https://upstream.example');
  assert.equal(location.searchParams.get('redirect_uri'), `${ISSUER}/login/github/callback`);
  return location.searchParams.get('state') ?? assert.fail('no state');
}

/** Finishes a sign-in as `profile`. */
async function finish(state: string, profile: UpstreamProfile, cookie?: string) {
  github.profiles.set('code-1', profile);
  const headers: Record<string, string> = cookie === undefined ? {} : { cookie };
  return t.app.request(`/login/github/callback?code=code-1&state=${state}`, { headers });
}

async function signInWith(profile: UpstreamProfile, returnTo = '/account') {
  return finish(await start('/login/github', { return_to: returnTo }), profile);
}

async function whoIs(cookie: string): Promise<string> {
  const response = await t.app.request('/account', { headers: { cookie } });
  assert.equal(response.status, 200);
  return response.text();
}

describe('GET /login', () => {
  it('offers each configured sign-in service', async () => {
    const page = await (await t.app.request('/login')).text();
    assert.match(page, /Continue with\s+GitHub/);
    assert.doesNotMatch(page, /WordPress/);
  });

  it('sends a signed-in browser on to where it was going', async () => {
    const { cookie } = signIn(t);
    const response = await t.app.request('/login?return_to=/authorize%3Fx%3D1', {
      headers: { cookie },
    });
    assert.equal(response.headers.get('location'), '/authorize?x=1');
  });
});

describe('signing in with a sign-in service', () => {
  it('refuses a form posted from another site', async () => {
    const response = await t.app.request('/login/github', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'https://evil.example',
      },
      body: '',
    });
    assert.equal(response.status, 403);
  });

  it('creates the first user as an admin, signs them in and returns them', async () => {
    const response = await signInWith(ada, '/authorize?client_id=x');
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/authorize?client_id=x');
    const [user] = t.store.listUsers();
    assert.equal(user?.name, 'Ada Lovelace');
    assert.equal(user?.isAdmin, true);
    assert.match(await whoIs(sessionCookieOf(response)), /Ada Lovelace/);
  });

  it('creates later users without admin rights', async () => {
    signIn(t, { name: 'First' });
    await signInWith(ada);
    assert.equal(t.store.listUsers().find((user) => user.name === 'Ada Lovelace')?.isAdmin, false);
  });

  it('signs a known identity in as its owner', async () => {
    await signInWith(ada);
    const again = await signInWith({ ...ada, verifiedEmails: [] });
    assert.equal(t.store.countUsers(), 1);
    assert.match(await whoIs(sessionCookieOf(again)), /Ada Lovelace/);
  });

  it('attaches a new identity to the user who holds its verified email', async () => {
    const owner = signIn(t, { name: 'Owner' });
    t.store.recordIdentity(owner.user.id, {
      provider: 'email',
      subject: 'ada@example.com',
      verifiedEmails: ['ada@example.com'],
    });
    const response = await signInWith(ada);
    assert.equal(t.store.findIdentityOwner('github', '1'), owner.user.id);
    assert.match(await whoIs(sessionCookieOf(response)), /Owner/);
  });

  it('never matches an account on an unverified email', async () => {
    const owner = signIn(t, { name: 'Owner' });
    t.store.recordIdentity(owner.user.id, {
      provider: 'email',
      subject: 'ada@example.com',
      verifiedEmails: ['ada@example.com'],
    });
    await signInWith({ ...ada, verifiedEmails: [] });
    assert.notEqual(t.store.findIdentityOwner('github', '1'), owner.user.id);
  });

  it('never returns to another site', async () => {
    const response = await signInWith(ada, 'https://evil.example/');
    assert.equal(response.headers.get('location'), '/account');
  });

  it('refuses a state that was already used', async () => {
    const state = await start('/login/github');
    await finish(state, ada);
    const again = await finish(state, ada);
    assert.equal(again.status, 400);
  });

  it('refuses a state it never issued', async () => {
    assert.equal((await finish('forged', ada)).status, 400);
  });

  it('shows an error when the sign-in service fails', async () => {
    const state = await start('/login/github');
    const response = await t.app.request(`/login/github/callback?code=unknown&state=${state}`);
    assert.equal(response.status, 502);
    assert.equal(t.store.countUsers(), 0);
  });

  it('signs out', async () => {
    const response = await signInWith(ada);
    const cookie = sessionCookieOf(response);
    await t.app.request('/logout', { method: 'POST', headers: formHeaders(cookie) });
    const account = await t.app.request('/account', { headers: { cookie } });
    assert.equal(account.status, 302);
  });
});

describe('linking a sign-in from /account', () => {
  it('sends a visitor without a session to sign in first', async () => {
    const response = await t.app.request('/account');
    assert.equal(response.headers.get('location'), '/login?return_to=%2Faccount');
  });

  it('attaches the identity to the signed-in user', async () => {
    const bob = signIn(t, { name: 'Bob' });
    const state = await start('/account/link/github', {}, bob.cookie);
    const response = await finish(state, ada, bob.cookie);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/account?notice=linked');
    assert.equal(t.store.findIdentityOwner('github', '1'), bob.user.id);
    const page = await t.app.request('/account?notice=linked', { headers: { cookie: bob.cookie } });
    assert.match(await page.text(), /Sign-in added/);
  });

  it('links even when the email belongs to someone else', async () => {
    const other = signIn(t, { name: 'Other' });
    t.store.recordIdentity(other.user.id, {
      provider: 'email',
      subject: 'ada@example.com',
      verifiedEmails: ['ada@example.com'],
    });
    const bob = signIn(t, { name: 'Bob' });
    await finish(await start('/account/link/github', {}, bob.cookie), ada, bob.cookie);
    assert.equal(t.store.findIdentityOwner('github', '1'), bob.user.id);
  });

  it('refuses an identity that another user owns', async () => {
    const owner = signIn(t, { name: 'Owner' });
    t.store.recordIdentity(owner.user.id, ada);
    const bob = signIn(t, { name: 'Bob' });
    const response = await finish(
      await start('/account/link/github', {}, bob.cookie),
      ada,
      bob.cookie,
    );
    assert.equal(response.status, 409);
    assert.match(await response.text(), /belongs to another WompLand account/);
    assert.equal(t.store.findIdentityOwner('github', '1'), owner.user.id);
  });

  it('refuses to finish in a browser where the linking user is not signed in', async () => {
    const bob = signIn(t, { name: 'Bob' });
    const state = await start('/account/link/github', {}, bob.cookie);
    const response = await finish(state, ada);
    assert.equal(response.status, 403);
    assert.equal(t.store.findIdentityOwner('github', '1'), undefined);
  });
});
