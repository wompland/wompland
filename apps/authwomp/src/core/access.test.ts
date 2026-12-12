import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mayUse, parseGroupName } from './access.ts';
import type { User } from './account.ts';
import type { GroupId, UserId } from './ids.ts';

const ada: User = { id: 'ada' as UserId, name: 'Ada', isAdmin: false, createdAt: '' };
const guest = 'guest' as GroupId;
const premium = 'premium' as GroupId;

describe('mayUse', () => {
  it('lets anyone use an app open to everyone', () => {
    assert.equal(mayUse(ada, [], { kind: 'everyone' }), true);
  });

  it('lets in a member of any of the chosen groups', () => {
    assert.equal(mayUse(ada, [guest, premium], { kind: 'groups', groupIds: [premium] }), true);
    assert.equal(mayUse(ada, [guest], { kind: 'groups', groupIds: [premium] }), false);
  });

  it('closes an app with no groups to everyone but admins', () => {
    assert.equal(mayUse(ada, [guest], { kind: 'groups', groupIds: [] }), false);
    assert.equal(mayUse({ ...ada, isAdmin: true }, [], { kind: 'groups', groupIds: [] }), true);
  });
});

describe('parseGroupName', () => {
  it('tidies whitespace', () => assert.equal(parseGroupName('  Beta   testers '), 'Beta testers'));
  it('refuses an empty or long name', () => {
    assert.equal(parseGroupName('  '), undefined);
    assert.equal(parseGroupName('x'.repeat(41)), undefined);
  });
});
