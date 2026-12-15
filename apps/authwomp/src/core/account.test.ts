import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AccountFacts } from './account.ts';
import {
  canRemoveSignIn,
  parseDisplayName,
  parseUsername,
  resolveAccount,
  usernameSuggestions,
} from './account.ts';
import type { UserId } from './ids.ts';

const ada = 'ada' as UserId;
const bob = 'bob' as UserId;

function facts(overrides: Partial<AccountFacts>): AccountFacts {
  return {
    profile: { provider: 'github', subject: '42', verifiedEmails: ['ada@example.com'] },
    identityOwner: undefined,
    linkingUser: undefined,
    verifiedEmailOwners: [],
    userCount: 5,
    ...overrides,
  };
}

describe('resolveAccount', () => {
  describe('a known identity', () => {
    it('signs in as its owner', () => {
      assert.deepEqual(resolveAccount(facts({ identityOwner: ada })), {
        kind: 'signIn',
        userId: ada,
      });
    });

    it('signs in as its owner even when its email belongs to someone else', () => {
      assert.deepEqual(resolveAccount(facts({ identityOwner: ada, verifiedEmailOwners: [bob] })), {
        kind: 'signIn',
        userId: ada,
      });
    });

    it('is a conflict when another user tries to link it', () => {
      assert.deepEqual(resolveAccount(facts({ identityOwner: ada, linkingUser: bob })), {
        kind: 'conflict',
        ownerId: ada,
      });
    });

    it('changes nothing when its owner links it again', () => {
      assert.deepEqual(resolveAccount(facts({ identityOwner: ada, linkingUser: ada })), {
        kind: 'signIn',
        userId: ada,
      });
    });
  });

  describe('a new identity', () => {
    it('is attached to the linking user', () => {
      assert.deepEqual(resolveAccount(facts({ linkingUser: ada })), { kind: 'link', userId: ada });
    });

    it('is attached to the linking user even when its email belongs to someone else', () => {
      assert.deepEqual(resolveAccount(facts({ linkingUser: ada, verifiedEmailOwners: [bob] })), {
        kind: 'link',
        userId: ada,
      });
    });

    it('is attached to the one user who holds its verified email', () => {
      assert.deepEqual(resolveAccount(facts({ verifiedEmailOwners: [bob, bob] })), {
        kind: 'link',
        userId: bob,
      });
    });

    it('matches no one when two users hold its verified emails', () => {
      assert.deepEqual(resolveAccount(facts({ verifiedEmailOwners: [ada, bob] })), {
        kind: 'create',
        isAdmin: false,
      });
    });

    it('creates a user when nothing matches', () => {
      assert.deepEqual(resolveAccount(facts({})), { kind: 'create', isAdmin: false });
    });

    it('makes the first user an admin', () => {
      assert.deepEqual(resolveAccount(facts({ userCount: 0 })), { kind: 'create', isAdmin: true });
    });
  });
});

describe('canRemoveSignIn', () => {
  it('keeps the last way to sign in', () => {
    assert.equal(canRemoveSignIn({ identities: 1, passkeys: 0 }), false);
    assert.equal(canRemoveSignIn({ identities: 0, passkeys: 1 }), false);
  });

  it('removes one of several ways to sign in', () => {
    assert.equal(canRemoveSignIn({ identities: 2, passkeys: 0 }), true);
    assert.equal(canRemoveSignIn({ identities: 1, passkeys: 1 }), true);
  });
});

describe('parseDisplayName', () => {
  it('trims the name and collapses runs of spaces', () => {
    assert.equal(parseDisplayName('  Ada   Lovelace '), 'Ada Lovelace');
  });

  it('refuses an empty name', () => {
    assert.equal(parseDisplayName('   '), undefined);
  });

  it('refuses a name longer than 80 characters', () => {
    assert.equal(parseDisplayName('a'.repeat(80)), 'a'.repeat(80));
    assert.equal(parseDisplayName('a'.repeat(81)), undefined);
  });

  it('counts characters, not UTF-16 units', () => {
    assert.equal(parseDisplayName('🙂'.repeat(80)), '🙂'.repeat(80));
  });

  it('refuses control characters', () => {
    assert.equal(parseDisplayName('Ada\u0000Lovelace'), undefined);
    assert.equal(parseDisplayName('Ada\nLovelace'), 'Ada Lovelace');
  });
});

describe('parseUsername', () => {
  it('lowercases and trims', () => {
    assert.equal(parseUsername(' Ada-Lovelace1 '), 'ada-lovelace1');
  });

  for (const raw of [
    'a',
    'a'.repeat(31),
    'ada_l',
    'ada.l',
    'ada/l',
    'ada l',
    '-ada',
    'ada-',
    'a--b',
    'é-ada',
  ]) {
    it(`refuses ${raw}`, () => assert.equal(parseUsername(raw), undefined));
  }

  it('refuses names that would pass for WompLand', () => {
    assert.equal(parseUsername('Admin'), undefined);
  });
});

describe('usernameSuggestions', () => {
  it('makes usernames from names and email parts, then numbered ones', () => {
    assert.deepEqual(usernameSuggestions(['Zoë Ångström', 'zoe.a']).slice(0, 4), [
      'zoe-angstrom',
      'zoe-a',
      'zoe-angstrom-2',
      'zoe-a-2',
    ]);
  });

  it('skips sources that make no valid username, and repeats', () => {
    assert.deepEqual(usernameSuggestions(['a', 'admin', '!!!']), []);
    assert.equal(usernameSuggestions(['Ada', 'ada']).length, 9);
  });

  it('keeps long suggestions within the length limit', () => {
    for (const suggestion of usernameSuggestions(['x'.repeat(40)])) {
      assert.ok(suggestion.length <= 30, suggestion);
    }
  });
});
