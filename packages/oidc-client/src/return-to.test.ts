import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { safeReturnTo } from './return-to.ts';

describe('safeReturnTo', () => {
  it('keeps a path with its query and fragment', () => {
    assert.equal(safeReturnTo('/pipes?x=1#/editor'), '/pipes?x=1#/editor');
  });

  for (const value of [
    undefined,
    '',
    'https://evil.example/',
    '//evil.example/',
    '/\\evil.example',
  ]) {
    it(`sends ${JSON.stringify(value)} home`, () => {
      assert.equal(safeReturnTo(value), '/');
    });
  }
});
