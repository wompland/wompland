import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, it } from 'node:test';
import type { UserId } from '../core/ids.ts';
import { Store } from './store/store.ts';
import type { SignedIn, TestApp } from './testing.ts';
import { createTestApp, formHeaders, signIn } from './testing.ts';

let t: TestApp;
let ada: SignedIn;
let bob: SignedIn;

beforeEach(async () => {
  t = await createTestApp();
  ada = signIn(t, { name: 'Ada', username: null });
  bob = signIn(t, { name: 'Bob', username: null });
});

/** Posts the form and returns the notice it leads to, or the page it shows again with the problem. */
async function choose(person: SignedIn, username: string): Promise<string> {
  const response = await t.app.request('/account/username', {
    method: 'POST',
    headers: formHeaders(person.cookie),
    body: new URLSearchParams({ username }).toString(),
  });
  if (response.status === 400) return response.text();
  assert.equal(response.status, 302);
  return (
    new URL(response.headers.get('location') ?? '', 'https://x.example').searchParams.get(
      'notice',
    ) ?? ''
  );
}

async function page(person: SignedIn, path: string): Promise<string> {
  return (await t.app.request(path, { headers: { cookie: person.cookie } })).text();
}

async function accountPage(person: SignedIn): Promise<string> {
  return (await t.app.request('/account', { headers: { cookie: person.cookie } })).text();
}

function usernameOf(person: SignedIn): string | undefined {
  return t.store.accounts.get(person.user.id).username;
}

describe('usernames', () => {
  it('starts without one and saves the one a person picks', async () => {
    assert.equal(usernameOf(ada), undefined);
    assert.equal(await choose(ada, ' Ada '), 'username-saved');
    assert.equal(usernameOf(ada), 'ada');
  });

  it("refuses someone else's username, whatever its case", async () => {
    await choose(ada, 'ada');
    const shown = await choose(bob, 'ADA');
    assert.match(shown, /Someone else has that username\./);
    assert.match(shown, /name="username"\s+value="ADA"/);
    assert.equal(usernameOf(bob), undefined);
  });

  it('lets a person save their own username again', async () => {
    await choose(ada, 'ada');
    assert.equal(await choose(ada, 'ada'), 'username-saved');
  });

  it('keeps the old username when the new one is not valid', async () => {
    await choose(ada, 'ada');
    const shown = await choose(ada, 'ada lovelace');
    assert.match(shown, /Usernames need 2 to 30 letters/);
    assert.match(shown, /name="username"\s+value="ada lovelace"/);
    assert.equal(usernameOf(ada), 'ada');
  });

  it('frees a username when its holder changes it', async () => {
    await choose(ada, 'ada');
    await choose(ada, 'countess');
    assert.equal(await choose(bob, 'ada'), 'username-saved');
  });

  it('warns about published URLs only once there is a username to change', async () => {
    assert.doesNotMatch(await page(ada, '/account/username'), /might break your published URLs/);
    await choose(ada, 'ada');
    const form = await page(ada, '/account/username');
    assert.match(form, /might break your published URLs/);
    assert.match(form, /name="username"\s+value="ada"/);
  });

  it('shows the username read-only on the account page, with a link to change it', async () => {
    assert.match(
      await accountPage(ada),
      /None yet[\s\S]*href="\/account\/username"[^>]*>\s*Pick a username/,
    );
    await choose(ada, 'ada');
    const account = await accountPage(ada);
    assert.match(account, /@ada/);
    assert.match(account, /href="\/account\/username"[^>]*>\s*Change username/);
    assert.doesNotMatch(account, /name="username"/);
  });

  it('checks the username on the change page as it is typed, with the same script as the finish page', async () => {
    const form = await page(ada, '/account/username');
    assert.match(form, /src="\/assets\/username-check\.js\?v=[^"]+"/);
    assert.match(form, /data-username-form/);
    assert.match(form, /data-username-message/);
  });

  it('lists preferred_username in the discovery document', async () => {
    const response = await t.app.request('/.well-known/openid-configuration');
    const config = (await response.json()) as { claims_supported: string[] };
    assert.ok(config.claims_supported.includes('preferred_username'));
  });

  it('opens a database from before usernames and primary emails, and keeps usernames unique', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'authwomp-')), 'old.db');
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, picture TEXT,
      is_admin INTEGER NOT NULL, created_at TEXT NOT NULL)`);
    old.exec(
      "INSERT INTO users VALUES ('u1', 'Ada', NULL, 1, 'now'), ('u2', 'Bob', NULL, 0, 'now')",
    );
    old.close();
    const store = new Store(path);
    assert.equal(store.accounts.get('u1' as UserId).username, undefined);
    store.accounts.setUsername('u1' as UserId, 'ada');
    assert.equal(store.accounts.findByUsername('ada')?.id, 'u1');
    assert.throws(() => store.accounts.setUsername('u2' as UserId, 'ada'), /UNIQUE/);
    store.accounts.setPrimaryEmail('u1' as UserId, 'ada@example.com');
    assert.equal(store.accounts.get('u1' as UserId).primaryEmail, 'ada@example.com');
    store.close();
  });
});
