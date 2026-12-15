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

/** A sign-in in progress: the state the sign-in service was sent and the browser's binding cookie. */
interface Started {
  state: string;
  binding: string;
}

/** Starts a sign-in at `path`, as a browser would. */
async function start(
  path: string,
  form: Record<string, string> = {},
  cookie?: string,
): Promise<Started> {
  const response = await t.app.request(path, {
    method: 'POST',
    headers: formHeaders(cookie),
    body: new URLSearchParams(form),
  });
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get('location') ?? '');
  assert.equal(location.origin, 'https://upstream.example');
  assert.equal(location.searchParams.get('redirect_uri'), `${ISSUER}/login/github/callback`);
  const binding = /authwomp_oauth=[^;]+/.exec(response.headers.get('set-cookie') ?? '')?.[0];
  return {
    state: location.searchParams.get('state') ?? assert.fail('no state'),
    binding: binding ?? assert.fail('no binding cookie'),
  };
}

/** Finishes a sign-in as `profile` in the browser that started it, also holding `cookie`. */
async function finish(started: Started, profile: UpstreamProfile, cookie?: string) {
  return callback(started.state, profile, [started.binding, cookie].filter(Boolean).join('; '));
}

/** The sign-in service sends a browser holding `cookie` back with `state`. */
async function callback(state: string, profile: UpstreamProfile, cookie: string) {
  github.profiles.set('code-1', profile);
  return t.app.request(`/login/github/callback?code=code-1&state=${state}`, {
    headers: cookie === '' ? {} : { cookie },
  });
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

  it('creates the first user as an admin, signs them in and asks for a username on the way back', async () => {
    const response = await signInWith(ada, '/authorize?client_id=x');
    assert.equal(response.status, 302);
    assert.equal(
      response.headers.get('location'),
      '/account/welcome?return_to=%2Fauthorize%3Fclient_id%3Dx',
    );
    const [user] = t.store.accounts.list();
    assert.equal(user?.name, 'Ada Lovelace');
    assert.equal(user?.isAdmin, true);
    assert.match(await whoIs(sessionCookieOf(response)), /Ada Lovelace/);
  });

  it('creates later users without admin rights', async () => {
    signIn(t, { name: 'First' });
    await signInWith(ada);
    assert.equal(
      t.store.accounts.list().find((user) => user.name === 'Ada Lovelace')?.isAdmin,
      false,
    );
  });

  it('signs a known identity in as its owner', async () => {
    await signInWith(ada);
    const again = await signInWith({ ...ada, verifiedEmails: [] });
    assert.equal(t.store.accounts.count(), 1);
    assert.match(await whoIs(sessionCookieOf(again)), /Ada Lovelace/);
  });

  it('attaches a new identity to the user who holds its verified email', async () => {
    const owner = signIn(t, { name: 'Owner' });
    t.store.accounts.recordIdentity(owner.user.id, {
      provider: 'email',
      subject: 'ada@example.com',
      verifiedEmails: ['ada@example.com'],
    });
    const response = await signInWith(ada);
    assert.equal(t.store.accounts.findIdentityOwner('github', '1'), owner.user.id);
    assert.match(await whoIs(sessionCookieOf(response)), /Owner/);
  });

  it('never matches an account on an unverified email', async () => {
    const owner = signIn(t, { name: 'Owner' });
    t.store.accounts.recordIdentity(owner.user.id, {
      provider: 'email',
      subject: 'ada@example.com',
      verifiedEmails: ['ada@example.com'],
    });
    await signInWith({ ...ada, verifiedEmails: [] });
    assert.notEqual(t.store.accounts.findIdentityOwner('github', '1'), owner.user.id);
  });

  it('never returns to another site', async () => {
    const response = await signInWith(ada, 'https://evil.example/');
    assert.equal(response.headers.get('location'), '/account/welcome?return_to=%2Faccount');
  });

  it('refuses a state that was already used', async () => {
    const started = await start('/login/github');
    await finish(started, ada);
    const again = await finish(started, ada);
    assert.equal(again.status, 400);
  });

  it('refuses a state it never issued', async () => {
    const { binding } = await start('/login/github');
    assert.equal((await finish({ state: 'forged', binding }, ada)).status, 400);
  });

  it('refuses to finish in a browser that did not start the sign-in', async () => {
    const mallory = await start('/login/github');
    const victim = signIn(t, { name: 'Victim' });
    const response = await callback(mallory.state, { ...ada, name: 'Mallory' }, victim.cookie);
    assert.equal(response.status, 403);
    assert.doesNotMatch(response.headers.get('set-cookie') ?? '', /authwomp_session=[^;]/);
    assert.match(await whoIs(victim.cookie), /Victim/);
    assert.equal(t.store.accounts.findIdentityOwner('github', '1'), undefined);
  });

  it('keeps the binding when a callback it did not start arrives', async () => {
    const started = await start('/login/github');
    const forged = await callback('forged', ada, started.binding);
    assert.doesNotMatch(forged.headers.get('set-cookie') ?? '', /authwomp_oauth=;/);
    assert.equal((await finish(started, ada)).status, 302);
  });

  it('refuses a binding cookie from another sign-in', async () => {
    const mallory = await start('/login/github');
    const victim = await start('/login/github');
    const response = await finish({ state: mallory.state, binding: victim.binding }, ada);
    assert.equal(response.status, 403);
    assert.equal(t.store.accounts.count(), 0);
  });

  it('binds the sign-in with a short-lived, script-proof cookie and clears it after', async () => {
    const response = await t.app.request('/login/github', {
      method: 'POST',
      headers: formHeaders(),
      body: '',
    });
    const set = response.headers.get('set-cookie') ?? '';
    assert.match(
      set,
      /authwomp_oauth=[^;]+; Max-Age=600; Path=\/login; HttpOnly; Secure; SameSite=Lax/,
    );
    const started = await start('/login/github');
    const finished = await finish(started, ada);
    assert.match(finished.headers.get('set-cookie') ?? '', /authwomp_oauth=; Max-Age=0/);
  });

  it('sends the sign-in service a PKCE challenge and redeems the code with its verifier', async () => {
    await signInWith(ada);
    assert.equal(github.verified, true);
  });

  it('counts sign-ins by method and result', async () => {
    await signInWith(ada);
    await signInWith(ada);
    assert.equal(await t.counted('authwomp.sign_ins', { method: 'github', result: 'create' }), 1);
    assert.equal(await t.counted('authwomp.sign_ins', { method: 'github', result: 'signIn' }), 1);
  });

  it('shows an error when the sign-in service fails', async () => {
    const started = await start('/login/github');
    const response = await t.app.request(
      `/login/github/callback?code=unknown&state=${started.state}`,
      { headers: { cookie: started.binding } },
    );
    assert.equal(response.status, 502);
    assert.equal(t.store.accounts.count(), 0);
    assert.equal(await t.counted('authwomp.sign_ins', { method: 'github', result: 'failed' }), 1);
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
    const started = await start('/account/link/github', {}, bob.cookie);
    const response = await finish(started, ada, bob.cookie);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/account?notice=linked');
    assert.equal(t.store.accounts.findIdentityOwner('github', '1'), bob.user.id);
    const page = await t.app.request('/account?notice=linked', { headers: { cookie: bob.cookie } });
    assert.match(await page.text(), /Sign-in added/);
  });

  it('links even when the email belongs to someone else', async () => {
    const other = signIn(t, { name: 'Other' });
    t.store.accounts.recordIdentity(other.user.id, {
      provider: 'email',
      subject: 'ada@example.com',
      verifiedEmails: ['ada@example.com'],
    });
    const bob = signIn(t, { name: 'Bob' });
    await finish(await start('/account/link/github', {}, bob.cookie), ada, bob.cookie);
    assert.equal(t.store.accounts.findIdentityOwner('github', '1'), bob.user.id);
  });

  it('refuses an identity that another user owns', async () => {
    const owner = signIn(t, { name: 'Owner' });
    t.store.accounts.recordIdentity(owner.user.id, ada);
    const bob = signIn(t, { name: 'Bob' });
    const response = await finish(
      await start('/account/link/github', {}, bob.cookie),
      ada,
      bob.cookie,
    );
    assert.equal(response.status, 409);
    assert.match(await response.text(), /belongs to another WompLand account/);
    assert.equal(t.store.accounts.findIdentityOwner('github', '1'), owner.user.id);
  });

  it('refuses to finish in a browser where the linking user is not signed in', async () => {
    const bob = signIn(t, { name: 'Bob' });
    const started = await start('/account/link/github', {}, bob.cookie);
    const response = await finish(started, ada);
    assert.equal(response.status, 403);
    assert.equal(t.store.accounts.findIdentityOwner('github', '1'), undefined);
  });
});
