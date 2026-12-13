import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { ClientId, UserId } from '../core/ids.ts';
import type { UpstreamProfile } from '../core/account.ts';
import { hashToken } from '../core/ids.ts';
import type { CodeGrant } from './store.ts';
import { ACCESS_TOKEN_LIFETIME_MS, CODE_LIFETIME_MS, SESSION_LIFETIME_MS, Store } from './store.ts';
import { TestClock } from './testing.ts';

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
    codeChallenge: 'challenge',
    authTime: 1,
  };
}

describe('Store', () => {
  it('finds a session by its id until it expires', () => {
    const user = store.createUser({ name: 'Ada', isAdmin: false });
    const id = store.createSession(user.id);
    assert.equal(store.findSession(id)?.userId, user.id);
    clock.advance(SESSION_LIFETIME_MS);
    assert.equal(store.findSession(id), undefined);
  });

  it('redeems a code once', () => {
    const user = store.createUser({ name: 'Ada', isAdmin: false });
    const code = store.createCode(grant(user.id));
    assert.deepEqual(store.takeCode(code), { ...grant(user.id), codeHash: hashToken(code) });
    assert.equal(store.takeCode(code), undefined);
  });

  it('refuses a code after it expires', () => {
    const user = store.createUser({ name: 'Ada', isAdmin: false });
    const code = store.createCode(grant(user.id));
    clock.advance(CODE_LIFETIME_MS);
    assert.equal(store.takeCode(code), undefined);
  });

  it('accepts an access token until it expires', () => {
    const user = store.createUser({ name: 'Ada', isAdmin: false });
    const token = store.createAccessToken({
      clientId: 'c' as ClientId,
      userId: user.id,
      scopes: ['openid'],
      codeHash: '',
    });
    assert.equal(store.findAccessToken(token)?.userId, user.id);
    clock.advance(ACCESS_TOKEN_LIFETIME_MS);
    assert.equal(store.findAccessToken(token), undefined);
  });

  it('redeems a ticket once, and only as the kind it was created as', () => {
    const ticket = store.createTicket('email', { email: 'a@example.com' });
    assert.equal(store.takeTicket('oauth', ticket), undefined);
    const other = store.createTicket('email', { email: 'b@example.com' });
    assert.deepEqual(store.takeTicket('email', other), { email: 'b@example.com' });
    assert.equal(store.takeTicket('email', other), undefined);
  });

  it('reads a ticket without redeeming it', () => {
    const ticket = store.createTicket('email', { email: 'a@example.com' });
    assert.deepEqual(store.findTicket('email', ticket), { email: 'a@example.com' });
    assert.equal(store.findTicket('oauth', ticket), undefined);
    assert.deepEqual(store.takeTicket('email', ticket), { email: 'a@example.com' });
    assert.equal(store.findTicket('email', ticket), undefined);
  });

  it('expires email tickets after 15 minutes and the others after 10', () => {
    const email = store.createTicket('email', {});
    const oauth = store.createTicket('oauth', {});
    clock.advance(10 * 60_000);
    assert.equal(store.takeTicket('oauth', oauth), undefined);
    assert.deepEqual(store.takeTicket('email', email), {});
  });

  it('finds the users who hold a verified email', () => {
    const ada = store.createUser({ name: 'Ada', isAdmin: false });
    const bob = store.createUser({ name: 'Bob', isAdmin: false });
    store.recordIdentity(ada.id, {
      provider: 'github',
      subject: '1',
      verifiedEmails: ['ada@example.com', 'shared@example.com'],
    });
    store.recordIdentity(bob.id, {
      provider: 'email',
      subject: 'shared@example.com',
      verifiedEmails: ['shared@example.com'],
    });
    assert.deepEqual(store.findVerifiedEmailOwners(['ada@example.com']), [ada.id]);
    assert.deepEqual(
      new Set(store.findVerifiedEmailOwners(['shared@example.com'])),
      new Set([ada.id, bob.id]),
    );
    assert.deepEqual(store.findVerifiedEmailOwners(['nobody@example.com']), []);
  });

  it('keeps an identity with its first owner when it is recorded again', () => {
    const ada = store.createUser({ name: 'Ada', isAdmin: false });
    const bob = store.createUser({ name: 'Bob', isAdmin: false });
    const profile = { provider: 'github' as const, subject: '1', verifiedEmails: [] };
    store.recordIdentity(ada.id, profile);
    store.recordIdentity(bob.id, { ...profile, username: 'renamed' });
    assert.equal(store.findIdentityOwner('github', '1'), ada.id);
    assert.equal(store.listIdentities(ada.id)[0]?.username, 'renamed');
  });

  it('makes no account when its first sign-in cannot be recorded', () => {
    const unusable = { provider: 'github', subject: null, verifiedEmails: [] };
    assert.throws(() =>
      store.signUp({ name: 'Ada', isAdmin: true }, unusable as unknown as UpstreamProfile),
    );
    assert.equal(store.countUsers(), 0);
    store.signUp(
      { name: 'Ada', isAdmin: true },
      { provider: 'github', subject: '1', verifiedEmails: [] },
    );
    assert.equal(store.countUsers(), 1);
  });
});
