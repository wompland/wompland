import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Identity, User } from './account.ts';
import type { UserId } from './ids.ts';
import {
  checkPrimaryEmail,
  missingFromProfile,
  parseDisplayName,
  parseUsername,
  usernameSuggestions,
} from './profile.ts';

const user: User = {
  id: 'ada' as UserId,
  name: 'Ada',
  isAdmin: false,
  createdAt: '2026-01-01T00:00:00.000Z',
};

function identity(verifiedEmails: string[], lastUsedAt: string): Identity {
  return {
    userId: user.id,
    provider: 'github',
    subject: lastUsedAt,
    verifiedEmails,
    createdAt: lastUsedAt,
    lastUsedAt,
  };
}

const work = identity(['ada@work.example'], '2026-01-02T00:00:00.000Z');

describe('missingFromProfile', () => {
  it('asks for a username, and an email only when one can be verified', () => {
    assert.deepEqual(missingFromProfile({ user, identities: [], canVerifyEmail: true }), [
      'username',
      'email',
    ]);
    assert.deepEqual(missingFromProfile({ user, identities: [], canVerifyEmail: false }), [
      'username',
    ]);
  });

  it('asks for nothing once there is a username and a verified email', () => {
    const named = { ...user, username: 'ada' };
    assert.deepEqual(
      missingFromProfile({ user: named, identities: [work], canVerifyEmail: true }),
      [],
    );
  });
});

describe('checkPrimaryEmail', () => {
  it('accepts only an email one of the identities has verified', () => {
    assert.deepEqual(checkPrimaryEmail('ada@work.example', [work]), {
      ok: true,
      value: 'ada@work.example',
    });
    assert.deepEqual(checkPrimaryEmail('eve@example.com', [work]), {
      ok: false,
      problem: 'unknown-email',
    });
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
