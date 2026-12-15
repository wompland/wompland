import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { TestApp } from './testing.ts';
import { createTestApp, FakeMailer, formHeaders, sessionCookieOf, signIn } from './testing.ts';

let t: TestApp;
let mailer: FakeMailer;

beforeEach(async () => {
  mailer = new FakeMailer();
  t = await createTestApp({ mailer });
});

async function post(path: string, form: Record<string, string>, cookie?: string) {
  return t.app.request(path, {
    method: 'POST',
    headers: formHeaders(cookie),
    body: new URLSearchParams(form),
  });
}

/** Asks for a sign-in link to `email` and returns the browser's binding cookie. */
async function requestLink(email: string): Promise<string> {
  const response = await post('/login/email', { email });
  assert.equal(response.status, 200);
  return /authwomp_email=[^;]+/.exec(response.headers.get('set-cookie') ?? '')?.[0] ?? '';
}

/** Opens the emailed link in a browser holding `cookie`. */
async function openLink(cookie?: string): Promise<Response> {
  return t.app.request(mailer.lastLink(), { headers: cookie === undefined ? {} : { cookie } });
}

/** Opens the emailed link and presses Continue, as a person would. */
async function followLink(cookie?: string): Promise<Response> {
  const page = await openLink(cookie);
  assert.equal(page.status, 200);
  const token = /name="token" value="([^"]+)"/.exec(await page.text())?.[1];
  assert.ok(token);
  return post('/login/email/verify', { token }, cookie);
}

const OTHER_BROWSER = /requested from another browser or device/;

describe('signing in with an email link', () => {
  it('offers the email form only when a mailer is configured', async () => {
    assert.match(await (await t.app.request('/login')).text(), /Email me a sign-in link/);
    const without = await createTestApp();
    assert.doesNotMatch(await (await without.app.request('/login')).text(), /Email me/);
  });

  it('emails a link that signs in a new user with a verified email, who then picks a username', async () => {
    const sent = await post('/login/email', {
      email: 'Ada@Example.com',
      return_to: '/authorize?x=1',
    });
    assert.equal(sent.status, 200);
    assert.equal(mailer.sent[0]?.to, 'ada@example.com');
    assert.match(mailer.sent[0]?.html ?? '', /href="https:\/\/auth\.example\/login\/email\/verify/);

    const response = await followLink();
    assert.equal(response.status, 302);
    assert.equal(
      response.headers.get('location'),
      '/account/welcome?return_to=%2Fauthorize%3Fx%3D1',
    );
    sessionCookieOf(response);
    const [user] = t.store.accounts.list();
    assert.equal(user?.name, 'ada');
    assert.deepEqual(
      t.store.accounts.listIdentities(user?.id ?? assert.fail())[0]?.verifiedEmails,
      ['ada@example.com'],
    );
  });

  it('signs in the user who already holds that verified email', async () => {
    const ada = signIn(t, { name: 'Ada' });
    t.store.accounts.recordIdentity(ada.user.id, {
      provider: 'github',
      subject: '1',
      verifiedEmails: ['ada@example.com'],
    });
    await post('/login/email', { email: 'ada@example.com' });
    await followLink();
    assert.equal(t.store.accounts.findIdentityOwner('email', 'ada@example.com'), ada.user.id);
  });

  it('works once', async () => {
    await post('/login/email', { email: 'ada@example.com' });
    const link = mailer.lastLink();
    assert.equal((await followLink()).status, 302);
    const token = new URL(link, 'https://auth.example').searchParams.get('token') ?? '';
    assert.equal((await post('/login/email/verify', { token })).status, 400);
  });

  it('expires after 15 minutes', async () => {
    await post('/login/email', { email: 'ada@example.com' });
    t.clock.advance(15 * 60_000);
    assert.equal((await openLink()).status, 400);
    assert.equal(t.store.accounts.count(), 0);
  });

  it('does not sign in when the link is only opened', async () => {
    await post('/login/email', { email: 'ada@example.com' });
    await t.app.request(mailer.lastLink());
    assert.equal(t.store.accounts.count(), 0);
    assert.equal((await followLink()).status, 302);
  });

  it('shows the address on the page the link opens', async () => {
    await requestLink('ada@example.com');
    assert.match(await (await openLink()).text(), /ada@example\.com/);
  });

  it('says plainly when the link was requested from another browser', async () => {
    const binding = await requestLink('mallory@example.com');
    assert.doesNotMatch(await (await openLink(binding)).text(), OTHER_BROWSER);
    assert.match(await (await openLink()).text(), OTHER_BROWSER);
  });

  it('still signs in from another device after the person continues', async () => {
    await requestLink('ada@example.com');
    const response = await followLink();
    assert.equal(response.status, 302);
    sessionCookieOf(response);
  });

  it('clears the binding cookie once the link is used', async () => {
    const binding = await requestLink('ada@example.com');
    const response = await followLink(binding);
    assert.match(response.headers.get('set-cookie') ?? '', /authwomp_email=; Max-Age=0/);
  });

  it('says a used link has expired as soon as it is opened', async () => {
    await requestLink('ada@example.com');
    await followLink();
    const page = await openLink();
    assert.equal(page.status, 400);
    assert.match(await page.text(), /expired or was already used/);
  });

  it('refuses an address that is not an email', async () => {
    assert.equal((await post('/login/email', { email: 'not-an-email' })).status, 400);
    assert.equal(mailer.sent.length, 0);
  });

  it('says so when the email cannot be sent', async () => {
    mailer.failing = true;
    assert.equal((await post('/login/email', { email: 'ada@example.com' })).status, 502);
  });
});

describe('adding an email address from /account', () => {
  it('says so on /account when the email cannot be sent', async () => {
    const bob = signIn(t, { name: 'Bob' });
    mailer.failing = true;
    const response = await post('/account/link/email', { email: 'bob@example.com' }, bob.cookie);
    assert.equal(response.headers.get('location'), '/account?notice=email-failed');
    const page = await t.app.request('/account?notice=email-failed', {
      headers: formHeaders(bob.cookie),
    });
    assert.match(await page.text(), /could not send the email/);
  });

  it('attaches the address once the signed-in user follows the link', async () => {
    const bob = signIn(t, { name: 'Bob' });
    const response = await post('/account/link/email', { email: 'bob@example.com' }, bob.cookie);
    assert.equal(response.headers.get('location'), '/account?notice=email-sent');
    assert.equal(mailer.sent[0]?.subject, 'Confirm your email address');

    const linked = await followLink(bob.cookie);
    assert.equal(linked.headers.get('location'), '/account?notice=linked');
    assert.equal(t.store.accounts.findIdentityOwner('email', 'bob@example.com'), bob.user.id);
  });

  it('refuses the link in a browser where that user is not signed in', async () => {
    const bob = signIn(t, { name: 'Bob' });
    await post('/account/link/email', { email: 'bob@example.com' }, bob.cookie);
    assert.equal((await followLink()).status, 403);
    assert.equal(t.store.accounts.findIdentityOwner('email', 'bob@example.com'), undefined);
  });

  it('refuses an address another user already signs in with', async () => {
    const owner = signIn(t, { name: 'Owner' });
    t.store.accounts.recordIdentity(owner.user.id, {
      provider: 'email',
      subject: 'shared@example.com',
      verifiedEmails: ['shared@example.com'],
    });
    const bob = signIn(t, { name: 'Bob' });
    await post('/account/link/email', { email: 'shared@example.com' }, bob.cookie);
    assert.equal((await followLink(bob.cookie)).status, 409);
  });
});
