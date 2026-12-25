import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { safeReturnTo } from './return-to.ts';

describe('safeReturnTo', () => {
  it('keeps a path with its query', () => {
    assert.equal(safeReturnTo('/authorize?client_id=a&state=b'), '/authorize?client_id=a&state=b');
  });

  for (const value of [
    undefined,
    '',
    'https://evil.example/',
    '//evil.example/',
    '/\\evil.example/',
    '/.//evil.example/',
    '/a/..//evil.example/',
    'javascript:alert(1)',
    'account',
  ]) {
    it(`sends ${String(value)} to /account instead`, () => {
      assert.equal(safeReturnTo(value), '/account');
    });
  }
});
