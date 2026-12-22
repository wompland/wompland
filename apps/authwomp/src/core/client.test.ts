import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { InvalidClientError, parseRedirectUris } from './client.ts';

describe('parseRedirectUris', () => {
  it('reads one URI per line, ignoring blank lines and repeats', () => {
    assert.deepEqual(
      parseRedirectUris(
        'https://app.example/cb\n\n  http://localhost:3000/cb \nhttps://app.example/cb',
      ),
      ['https://app.example/cb', 'http://localhost:3000/cb'],
    );
  });

  for (const uri of [
    'http://app.example/cb',
    'https://app.example/cb#fragment',
    '/relative',
    'javascript:alert(1)',
  ]) {
    it(`refuses ${uri}`, () => {
      assert.throws(() => parseRedirectUris(uri), InvalidClientError);
    });
  }

  it('refuses an empty list', () => {
    assert.throws(() => parseRedirectUris('  \n'), InvalidClientError);
  });
});
