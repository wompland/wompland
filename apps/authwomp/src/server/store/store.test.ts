import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { ClientId, UserId } from '../../core/ids.ts';
import type { UpstreamProfile } from '../../core/account.ts';
import { hashToken } from '../../core/ids.ts';
import type { CodeGrant } from './grants.ts';
import { ACCESS_TOKEN_LIFETIME_MS, CODE_LIFETIME_MS } from './grants.ts';
import { SESSION_LIFETIME_MS } from './sessions.ts';
import { Store } from './store.ts';
import { TestClock } from '../testing.ts';

let clock: TestClock;
let store: Store;

beforeEach(() => {
  clock = new TestClock();
  store = new Store(':memory:', clock.now);
});

afterEach(() => store.close());

function grant(userId: UserId): CodeGrant {
  return {
    clientId: 'client' as ClientId,
    userId,
    redirectUri: 'https://app.example/callback',
    scopes: ['openid'],
    wompScopes: [],
    connects: false,
    codeChallenge: 'challenge',
    authTime: 1,
  };
}

describe('Store', () => {
  it('finds a session by its id until it expires', () => {
    const user = store.accounts.create({ name: 'Ada', isAdmin: false });
    const id = store.sessions.create(user.id);
    assert.equal(store.sessions.find(id)?.userId, user.id);
    clock.advance(SESSION_LIFETIME_MS);
    assert.equal(store.sessions.find(id), undefined);
  });

  it('redeems a code once', () => {
    const user = store.accounts.create({ name: 'Ada', isAdmin: false });
    const code = store.grants.createCode(grant(user.id));
    assert.deepEqual(store.grants.redeemCode(code), {
      ...grant(user.id),
      codeHash: hashToken(code),
    });
    assert.equal(store.grants.redeemCode(code), undefined);
  });

  it('refuses a code after it expires', () => {
    const user = store.accounts.create({ name: 'Ada', isAdmin: false });
    const code = store.grants.createCode(grant(user.id));
    clock.advance(CODE_LIFETIME_MS);
    assert.equal(store.grants.redeemCode(code), undefined);
  });

  it('accepts an access token until it expires', () => {
    const user = store.accounts.create({ name: 'Ada', isAdmin: false });
    const token = store.grants.createAccessToken({
      clientId: 'c' as ClientId,
      userId: user.id,
      scopes: ['openid'],
      codeHash: '',
    });
    assert.equal(store.grants.findAccessToken(token)?.userId, user.id);
    clock.advance(ACCESS_TOKEN_LIFETIME_MS);
    assert.equal(store.grants.findAccessToken(token), undefined);
  });

  it('redeems a ticket once, and only as the kind it was created as', () => {
    const ticket = store.tickets.create('email', { email: 'a@example.com' });
    assert.equal(store.tickets.take('oauth', ticket), undefined);
    const other = store.tickets.create('email', { email: 'b@example.com' });
    assert.deepEqual(store.tickets.take('email', other), { email: 'b@example.com' });
    assert.equal(store.tickets.take('email', other), undefined);
  });

  it('reads a ticket without redeeming it', () => {
    const ticket = store.tickets.create('email', { email: 'a@example.com' });
    assert.deepEqual(store.tickets.find('email', ticket), { email: 'a@example.com' });
    assert.equal(store.tickets.find('oauth', ticket), undefined);
    assert.deepEqual(store.tickets.take('email', ticket), { email: 'a@example.com' });
    assert.equal(store.tickets.find('email', ticket), undefined);
  });

  it('expires email tickets after 15 minutes and the others after 10', () => {
    const email = store.tickets.create('email', {});
    const oauth = store.tickets.create('oauth', {});
    clock.advance(10 * 60_000);
    assert.equal(store.tickets.take('oauth', oauth), undefined);
    assert.deepEqual(store.tickets.take('email', email), {});
  });

  it('finds the users who hold a verified email', () => {
    const ada = store.accounts.create({ name: 'Ada', isAdmin: false });
    const bob = store.accounts.create({ name: 'Bob', isAdmin: false });
    store.accounts.recordIdentity(ada.id, {
      provider: 'github',
      subject: '1',
      verifiedEmails: ['ada@example.com', 'shared@example.com'],
    });
    store.accounts.recordIdentity(bob.id, {
      provider: 'email',
      subject: 'shared@example.com',
      verifiedEmails: ['shared@example.com'],
    });
    assert.deepEqual(store.accounts.findVerifiedEmailOwners(['ada@example.com']), [ada.id]);
    assert.deepEqual(
      new Set(store.accounts.findVerifiedEmailOwners(['shared@example.com'])),
      new Set([ada.id, bob.id]),
    );
    assert.deepEqual(store.accounts.findVerifiedEmailOwners(['nobody@example.com']), []);
  });

  it('keeps an identity with its first owner when it is recorded again', () => {
    const ada = store.accounts.create({ name: 'Ada', isAdmin: false });
    const bob = store.accounts.create({ name: 'Bob', isAdmin: false });
    const profile = { provider: 'github' as const, subject: '1', verifiedEmails: [] };
    store.accounts.recordIdentity(ada.id, profile);
    store.accounts.recordIdentity(bob.id, { ...profile, username: 'renamed' });
    assert.equal(store.accounts.findIdentityOwner('github', '1'), ada.id);
    assert.equal(store.accounts.listIdentities(ada.id)[0]?.username, 'renamed');
  });

  it('makes no account when its first sign-in cannot be recorded', () => {
    const unusable = { provider: 'github', subject: null, verifiedEmails: [] };
    assert.throws(() =>
      store.accounts.signUp({ name: 'Ada', isAdmin: true }, unusable as unknown as UpstreamProfile),
    );
    assert.equal(store.accounts.count(), 0);
    store.accounts.signUp(
      { name: 'Ada', isAdmin: true },
      { provider: 'github', subject: '1', verifiedEmails: [] },
    );
    assert.equal(store.accounts.count(), 1);
  });

  it('adds the blocked column to a database made before it', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'authwomp-')), 'old.db');
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT,
      picture TEXT, is_admin INTEGER NOT NULL, created_at TEXT NOT NULL);
      INSERT INTO users VALUES ('u1', 'Ada', NULL, NULL, 1, '2025-01-01T00:00:00.000Z');`);
    old.close();
    const reopened = new Store(path, clock.now);
    const ada = 'u1' as UserId;
    assert.equal(reopened.accounts.get(ada).blockedAt, undefined);
    reopened.accounts.block(ada);
    assert.equal(reopened.accounts.get(ada).blockedAt, new Date(clock.now()).toISOString());
    reopened.close();
  });
});

describe('an app with keys', () => {
  const keys = [{ kid: 'k', x: 'x', y: 'y' }];

  /** A database on disk with such an app, opened the way an AuthWomp without keys does. */
  function databaseWithKeys() {
    const path = join(mkdtempSync(join(tmpdir(), 'authwomp-')), 'auth.db');
    const { accounts, clients } = new Store(path);
    const { id } = clients.create({
      name: 'River',
      redirectUris: [],
      access: { kind: 'everyone' },
      mayAskFor: [],
      mayConnect: false,
      isPartOfWompLand: false,
      authentication: { kind: 'keys', keys },
      createdBy: accounts.create({ name: 'Admin', isAdmin: true }).id,
    });
    assert.deepEqual(clients.get(id).authentication, { kind: 'keys', keys });
    return { path, id, older: new DatabaseSync(path) };
  }

  it('is not a public app to an older AuthWomp, which takes NULL for one', () => {
    const { older, id } = databaseWithKeys();
    const row = older.prepare('SELECT secret_hash FROM clients WHERE id = ?').get(id);
    assert.equal(row?.['secret_hash'], '');
  });

  it('has only the secret that an older AuthWomp gave it', () => {
    const { older, path, id } = databaseWithKeys();
    older.prepare('UPDATE clients SET secret_hash = ? WHERE id = ?').run('hash', id);
    const authentication = new Store(path).clients.get(id).authentication;
    assert.deepEqual(authentication, { kind: 'secret', hash: 'hash' });
  });
});
