import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { Client } from '../core/client.ts';
import type { TestApp } from './testing.ts';
import {
  createTestApp,
  FakeMailer,
  formHeaders,
  ISSUER,
  PKCE_CHALLENGE,
  REDIRECT_URI,
  registerClient,
  signIn,
} from './testing.ts';

let t: TestApp;
let mailer: FakeMailer;
let client: Client;

beforeEach(async () => {
  mailer = new FakeMailer();
  t = await createTestApp({ mailer });
  client = registerClient(t, 'public');
});

function authorizeUrl(): string {
  const params = new URLSearchParams({
    client_id: client.id,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: 'openid profile',
    state: 'state-1',
    code_challenge: PKCE_CHALLENGE,
    code_challenge_method: 'S256',
  });
  return `/authorize?${params.toString()}`;
}

function welcomeFor(continuation: string): string {
  return `/account/welcome?return_to=${encodeURIComponent(continuation)}`;
}

/** A browser that keeps the cookies AuthWomp sets, and does not follow redirects. */
class Browser {
  readonly #cookies = new Map<string, string>();

  constructor(cookie?: string) {
    if (cookie !== undefined) this.#keep([cookie]);
  }

  async get(path: string): Promise<Response> {
    return this.#keepFrom(await t.app.request(path, { headers: { cookie: this.#header() } }));
  }

  async post(path: string, form: Record<string, string>): Promise<Response> {
    const response = await t.app.request(path, {
      method: 'POST',
      headers: formHeaders(this.#header()),
      body: new URLSearchParams(form),
    });
    return this.#keepFrom(response);
  }

  /** Requests `path`, then each place it redirects to on AuthWomp, and returns the first answer that is not one. */
  async follow(path: string): Promise<{ path: string; response: Response }> {
    let response = await this.get(path);
    while (response.status === 302) {
      const location = new URL(response.headers.get('location') ?? '', ISSUER);
      if (location.origin !== ISSUER) break;
      path = location.pathname + location.search;
      response = await this.get(path);
    }
    return { path, response };
  }

  #header(): string {
    return [...this.#cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  #keepFrom(response: Response): Response {
    this.#keep(response.headers.getSetCookie().map((cookie) => cookie.split(';')[0] ?? ''));
    return response;
  }

  #keep(pairs: string[]): void {
    for (const pair of pairs) {
      const [name = '', value = ''] = pair.split('=');
      if (value === '') this.#cookies.delete(name);
      else this.#cookies.set(name, value);
    }
  }
}

/** Opens the last emailed link in `browser` and presses Continue. */
async function followEmailLink(browser: Browser): Promise<Response> {
  const page = await browser.get(mailer.lastLink());
  const token = /name="token" value="([^"]+)"/.exec(await page.text())?.[1];
  assert.ok(token, 'the link page has a token');
  return browser.post('/login/email/verify', { token });
}

/** Signs a new person in by email link on the way to `continuation`, and returns their browser. */
async function newAccountByEmail(
  continuation: string,
): Promise<{ browser: Browser; arrived: Response }> {
  const browser = new Browser();
  await browser.post('/login/email', { email: 'a@shll.me', return_to: continuation });
  return { browser, arrived: await followEmailLink(browser) };
}

function codeAt(response: Response): string {
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get('location') ?? '');
  assert.equal(location.origin + location.pathname, REDIRECT_URI);
  assert.equal(location.searchParams.get('state'), 'state-1');
  return location.searchParams.get('code') ?? assert.fail('no code');
}

describe('the finish-your-account page', () => {
  it('takes a new account from authorize through the page, then on to the app with a code', async () => {
    const { browser, arrived } = await newAccountByEmail(authorizeUrl());
    assert.equal(arrived.headers.get('location'), welcomeFor(authorizeUrl()));

    const page = await (await browser.get(welcomeFor(authorizeUrl()))).text();
    assert.match(page, /Finish your account/);
    assert.match(page, /name="name"\s+value="a"/);
    // "a" is too short to suggest as a username, so the field starts empty.
    assert.match(page, /name="username"\s+value=""/);
    assert.ok(page.includes(`name="return_to" value="${escapeHtml(authorizeUrl())}"`));
    assert.doesNotMatch(page, /Skip/);

    const saved = await browser.post('/account/welcome', {
      name: 'Andrew',
      username: 'andrew',
      return_to: authorizeUrl(),
    });
    const { path, response } = await browser.follow(saved.headers.get('location') ?? '');
    assert.equal(path, authorizeUrl());
    codeAt(response);
    assert.equal(t.store.accounts.findByUsername('andrew')?.name, 'Andrew');
  });

  it('suggests a free username made from the name', async () => {
    signIn(t, { name: 'Taken', username: 'ada-lovelace' });
    const ada = signIn(t, { name: 'Ada Lovelace', username: null });
    const page = await (await new Browser(ada.cookie).get(welcomeFor('/account'))).text();
    assert.match(page, /name="username"\s+value="ada-lovelace-2"/);
  });

  it('cannot continue without a valid username, and keeps what was typed', async () => {
    const ada = signIn(t, { name: 'Ada', username: null });
    signIn(t, { name: 'Bob', username: 'bob' });
    const browser = new Browser(ada.cookie);
    const cases = [
      { username: '', message: /Usernames need 2 to 30 letters/ },
      { username: 'No Spaces!', message: /Usernames need 2 to 30 letters/ },
      { username: 'admin', message: /A few names are reserved/ },
      { username: 'BOB', message: /Someone else has that username/ },
    ];
    for (const { username, message } of cases) {
      const response = await browser.post('/account/welcome', {
        name: 'Ada Byron',
        username,
        return_to: authorizeUrl(),
      });
      assert.equal(response.status, 400, username);
      const page = await response.text();
      assert.match(page, message);
      assert.match(page, /name="name"\s+value="Ada Byron"/);
      assert.match(page, new RegExp(`name="username"\\s+value="${username}"`));
      assert.ok(page.includes(`name="return_to" value="${escapeHtml(authorizeUrl())}"`));
    }
    assert.equal(t.store.accounts.get(ada.user.id).username, undefined);
    assert.equal(t.store.accounts.get(ada.user.id).name, 'Ada');
    const again = await browser.get(authorizeUrl());
    assert.equal(again.headers.get('location'), welcomeFor(authorizeUrl()));
  });

  it('refuses an empty name, and saves neither', async () => {
    const ada = signIn(t, { name: 'Ada', username: null });
    const response = await new Browser(ada.cookie).post('/account/welcome', {
      name: '  ',
      username: 'ada',
      return_to: '/account',
    });
    assert.equal(response.status, 400);
    assert.match(await response.text(), /Names need 1 to 80 characters/);
    assert.equal(t.store.accounts.get(ada.user.id).username, undefined);
  });

  it('sends an existing account without a username to the page on its next sign-in', async () => {
    const ada = signIn(t, { name: 'Ada', username: null });
    t.store.accounts.recordIdentity(ada.user.id, {
      provider: 'email',
      subject: 'ada@example.com',
      verifiedEmails: ['ada@example.com'],
    });
    const browser = new Browser();
    await browser.post('/login/email', { email: 'ada@example.com', return_to: authorizeUrl() });
    const arrived = await followEmailLink(browser);
    assert.equal(arrived.headers.get('location'), welcomeFor(authorizeUrl()));
  });

  it('never shows the page to an account that has a username and a verified email', async () => {
    const ada = signIn(t, { name: 'Ada' });
    t.store.accounts.recordIdentity(ada.user.id, {
      provider: 'email',
      subject: 'ada@example.com',
      verifiedEmails: ['ada@example.com'],
    });
    const browser = new Browser();
    await browser.post('/login/email', { email: 'ada@example.com', return_to: authorizeUrl() });
    const arrived = await followEmailLink(browser);
    assert.equal(arrived.headers.get('location'), authorizeUrl());
    codeAt(await browser.get(authorizeUrl()));
    const visited = await browser.get(welcomeFor(authorizeUrl()));
    assert.equal(visited.headers.get('location'), authorizeUrl());
  });

  it('gives no app a code for an account without a username, whatever the session', async () => {
    const ada = signIn(t, { name: 'Ada', username: null });
    t.store.accounts.recordIdentity(ada.user.id, {
      provider: 'github',
      subject: '1',
      verifiedEmails: ['ada@example.com'],
    });
    const response = await new Browser(ada.cookie).get(authorizeUrl());
    assert.equal(response.headers.get('location'), welcomeFor(authorizeUrl()));
  });

  it('never continues to another site or back to itself', async () => {
    const ada = signIn(t, { name: 'Ada', username: null });
    t.store.accounts.recordIdentity(ada.user.id, {
      provider: 'github',
      subject: '1',
      verifiedEmails: ['ada@example.com'],
    });
    const browser = new Browser(ada.cookie);
    for (const evil of ['https://evil.example/', '//evil.example/', '/\\evil.example']) {
      const page = await (await browser.get(welcomeFor(evil))).text();
      assert.match(page, /name="return_to" value="\/account"/, evil);
    }
    const saved = await browser.post('/account/welcome', {
      name: 'Ada',
      username: 'ada',
      return_to: 'https://evil.example/',
    });
    assert.equal(saved.headers.get('location'), welcomeFor('/account'));
    assert.equal((await browser.get(welcomeFor('/account'))).headers.get('location'), '/account');
    const loop = await browser.get(welcomeFor(welcomeFor('/account')));
    assert.equal(loop.headers.get('location'), '/account');
  });

  it('leaves the account page, sign-out and admin pages reachable', async () => {
    const admin = signIn(t, { name: 'Admin', isAdmin: true, username: null });
    const browser = new Browser(admin.cookie);
    const page = await (await browser.get(welcomeFor('/account'))).text();
    assert.match(page, /href="\/account"/);
    assert.match(page, /href="\/admin"/);
    assert.match(page, /action="\/logout"/);
    assert.equal((await browser.get('/account')).status, 200);
    assert.equal((await browser.get('/admin')).status, 200);
  });
});

describe('an account without a verified email', () => {
  function adaWithUsernameOnly() {
    return signIn(t, { name: 'Ada', username: 'ada' });
  }

  it('is sent to the page, which asks for an address', async () => {
    const browser = new Browser(adaWithUsernameOnly().cookie);
    const response = await browser.get(authorizeUrl());
    assert.equal(response.headers.get('location'), welcomeFor(authorizeUrl()));
    const page = await (await browser.get(welcomeFor(authorizeUrl()))).text();
    assert.match(page, /action="\/account\/welcome\/email"/);
    assert.doesNotMatch(page, /name="username"/);
  });

  it('gets a link, confirms it, and continues to the app with a code', async () => {
    const ada = adaWithUsernameOnly();
    const browser = new Browser(ada.cookie);
    const asked = await browser.post('/account/welcome/email', {
      email: 'Ada@Example.com',
      return_to: authorizeUrl(),
    });
    assert.equal(asked.headers.get('location'), `${welcomeFor(authorizeUrl())}&email_link=sent`);
    assert.equal(mailer.sent[0]?.to, 'ada@example.com');
    assert.equal(mailer.sent[0]?.subject, 'Confirm your email address');
    const page = await (await browser.get(asked.headers.get('location') ?? '')).text();
    assert.match(page, /Check your email/);

    const confirmed = await followEmailLink(browser);
    assert.equal(t.store.accounts.findIdentityOwner('email', 'ada@example.com'), ada.user.id);
    assert.equal(t.store.accounts.get(ada.user.id).primaryEmail, 'ada@example.com');
    const { path, response } = await browser.follow(confirmed.headers.get('location') ?? '');
    assert.equal(path, authorizeUrl());
    codeAt(response);
  });

  it('says so when the link could not be sent', async () => {
    mailer.failing = true;
    const browser = new Browser(adaWithUsernameOnly().cookie);
    const asked = await browser.post('/account/welcome/email', {
      email: 'ada@example.com',
      return_to: '/account',
    });
    const page = await (await browser.get(asked.headers.get('location') ?? '')).text();
    assert.match(page, /could not send the email/);
  });

  it('refuses an address that is not one, and keeps it', async () => {
    const browser = new Browser(adaWithUsernameOnly().cookie);
    const response = await browser.post('/account/welcome/email', {
      email: 'not-an-address',
      return_to: '/account',
    });
    assert.equal(response.status, 400);
    assert.match(await response.text(), /name="email"\s+value="not-an-address"/);
    assert.deepEqual(mailer.sent, []);
  });

  it('asks for both a username and an email on one page when both are missing', async () => {
    const ada = signIn(t, { name: 'Ada', username: null });
    const page = await (await new Browser(ada.cookie).get(welcomeFor('/account'))).text();
    assert.match(page, /name="username"/);
    assert.match(page, /action="\/account\/welcome\/email"/);
  });

  it('needs only a username when no mailer can verify an email', async () => {
    t = await createTestApp();
    client = registerClient(t, 'public');
    const browser = new Browser(adaWithUsernameOnly().cookie);
    codeAt(await browser.get(authorizeUrl()));
  });
});

describe('GET /account/username-check', () => {
  async function check(username: string, cookie: string) {
    const response = await t.app.request(
      `/account/username-check?${new URLSearchParams({ username }).toString()}`,
      { headers: { cookie, origin: 'https://evil.example' } },
    );
    assert.equal(response.headers.get('access-control-allow-origin'), null);
    return response;
  }

  it('says whether the signed-in person could take a username', async () => {
    const ada = signIn(t, { name: 'Ada', username: 'ada' });
    signIn(t, { name: 'Bob', username: 'bob' });
    const answer = async (name: string) => (await check(name, ada.cookie)).json();
    assert.deepEqual(await answer('free-one'), { ok: true });
    assert.deepEqual(await answer('ada'), { ok: true });
    assert.deepEqual(await answer('Bob'), {
      ok: false,
      message: 'Someone else has that username.',
    });
    for (const name of ['x', 'admin', 'no spaces']) {
      const result = (await answer(name)) as { ok: boolean; message: string };
      assert.equal(result.ok, false, name);
      assert.match(result.message, /Usernames need 2 to 30 letters/);
    }
  });

  it('answers only a signed-in session', async () => {
    const response = await t.app.request('/account/username-check?username=ada');
    assert.equal(response.status, 302);
    assert.match(response.headers.get('location') ?? '', /^\/login/);
  });
});

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;');
}

describe('the finish page and the account page', () => {
  it('refuse the same usernames and names with the same words', async () => {
    const ada = signIn(t, { name: 'Ada', username: null });
    signIn(t, { name: 'Bob', username: 'bob' });
    const browser = new Browser(ada.cookie);
    const problem = (page: string) =>
      /id="username-message"[^>]*>\s*([^<]*?)\s*</.exec(page)?.[1] ?? '';
    for (const username of ['', 'x', 'No Spaces!', 'admin', 'a--b', 'x'.repeat(31), 'BOB']) {
      const finish = await browser.post('/account/welcome', {
        name: 'Ada',
        username,
        return_to: '/account',
      });
      const change = await browser.post('/account/username', { username });
      const check = (await (
        await browser.get(`/account/username-check?${new URLSearchParams({ username }).toString()}`)
      ).json()) as { message: string };
      assert.equal(finish.status, 400, username);
      assert.equal(change.status, 400, username);
      const message = problem(await finish.text());
      assert.notEqual(message, '', username);
      assert.equal(problem(await change.text()), message, username);
      assert.equal(check.message, message, username);
    }
    for (const name of ['', '   ', 'x'.repeat(81), 'a\u0007b']) {
      const finish = await browser.post('/account/welcome', {
        name,
        username: 'ada',
        return_to: '/account',
      });
      const notice = await browser.post('/account/name', { name });
      const account = await (await browser.get(notice.headers.get('location') ?? '')).text();
      const message = /<p class="text-error text-small" role="alert">([^<]*)<\/p>/.exec(
        await finish.text(),
      )?.[1];
      assert.ok(message, JSON.stringify(name));
      assert.ok(account.includes(message), JSON.stringify(name));
    }
  });
});
