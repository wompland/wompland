import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Identity, User } from './account.ts';
import { claimsFor } from './claims.ts';
import type { UserId } from './ids.ts';

const user: User = {
  id: 'ada' as UserId,
  name: 'Ada Lovelace',
  picture: 'https://img.example/ada.png',
  isAdmin: false,
  createdAt: '2026-01-01T00:00:00.000Z',
};

function identity(overrides: Partial<Identity>): Identity {
  return {
    userId: user.id,
    provider: 'github',
    subject: '1',
    verifiedEmails: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    lastUsedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const github = identity({
  username: 'ada',
  profileUrl: 'https://github.com/ada',
  verifiedEmails: ['ada@github.example'],
  lastUsedAt: '2026-01-02T00:00:00.000Z',
});
const email = identity({
  provider: 'email',
  subject: 'ada@mail.example',
  verifiedEmails: ['ada@mail.example'],
  lastUsedAt: '2026-01-03T00:00:00.000Z',
});

describe('claimsFor', () => {
  it('gives only sub for the openid scope', () => {
    assert.deepEqual(claimsFor({ user, identities: [github, email], groupNames: [] }, ['openid']), {
      sub: 'ada',
    });
  });

  it('adds the profile claims for the profile scope', () => {
    assert.deepEqual(
      claimsFor({ user, identities: [github, email], groupNames: [] }, ['openid', 'profile']),
      {
        sub: 'ada',
        name: 'Ada Lovelace',
        picture: 'https://img.example/ada.png',
        profile: 'https://github.com/ada',
      },
    );
  });

  it('gives the WompLand username for the profile scope only', () => {
    const named = { ...user, username: 'countess' };
    assert.equal(
      claimsFor({ user: named, identities: [github], groupNames: [] }, ['openid', 'profile'])
        .preferred_username,
      'countess',
    );
    assert.deepEqual(claimsFor({ user: named, identities: [github], groupNames: [] }, ['openid']), {
      sub: 'ada',
    });
  });

  it('gives the verified email of the most recently used identity for the email scope', () => {
    assert.deepEqual(
      claimsFor({ user, identities: [github, email], groupNames: [] }, ['openid', 'email']),
      {
        sub: 'ada',
        email: 'ada@mail.example',
        email_verified: true,
      },
    );
  });

  it('skips identities without a verified email', () => {
    const unverified = identity({ lastUsedAt: '2026-02-01T00:00:00.000Z' });
    assert.equal(
      claimsFor({ user, identities: [github, unverified], groupNames: [] }, ['openid', 'email'])
        .email,
      'ada@github.example',
    );
  });

  it('leaves out email when no identity has a verified one', () => {
    assert.deepEqual(
      claimsFor({ user, identities: [identity({})], groupNames: [] }, ['openid', 'email']),
      { sub: 'ada' },
    );
  });

  it("gives the person's group names, sorted, for the groups scope only", () => {
    const source = { user, identities: [github], groupNames: ['Standard', 'Beta', 'Guest'] };
    assert.deepEqual(claimsFor(source, ['openid', 'groups']), {
      sub: 'ada',
      groups: ['Beta', 'Guest', 'Standard'],
    });
    assert.deepEqual(claimsFor(source, ['openid', 'profile']).groups, undefined);
  });

  it('gives an empty list for the groups scope when the person is in no group', () => {
    assert.deepEqual(claimsFor({ user, identities: [], groupNames: [] }, ['openid', 'groups']), {
      sub: 'ada',
      groups: [],
    });
  });

  it('gives the primary email while it is still verified, and the most recent one after', () => {
    const chosen = { ...user, primaryEmail: 'ada@github.example' };
    assert.equal(
      claimsFor({ user: chosen, identities: [github, email], groupNames: [] }, ['openid', 'email'])
        .email,
      'ada@github.example',
    );
    assert.equal(
      claimsFor({ user: chosen, identities: [email], groupNames: [] }, ['openid', 'email']).email,
      'ada@mail.example',
    );
  });
});
