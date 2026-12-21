import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Client } from './client.ts';
import { authenticateClient, InvalidClientError, parseRedirectUris } from './client.ts';
import { OAuthError } from './errors.ts';
import type { ClientId, UserId } from './ids.ts';
import { hashToken } from './ids.ts';

function client(secretHash: string | null): Client {
  return {
    id: 'c' as ClientId,
    name: 'App',
    redirectUris: [],
    secretHash,
    mayAskFor: [],
    mayConnect: false,
    access: { kind: 'everyone' },
    createdBy: 'u' as UserId,
    createdAt: '',
  };
}

describe('authenticateClient', () => {
  const confidential = client(hashToken('s3cret'));

  it('accepts the right secret', () => {
    assert.doesNotThrow(() => authenticateClient(confidential, 's3cret'));
  });

  it('refuses a wrong or missing secret', () => {
    assert.throws(() => authenticateClient(confidential, 'wrong'), OAuthError);
    assert.throws(() => authenticateClient(confidential, undefined), OAuthError);
  });

  it('accepts a public client with no secret, and refuses one that sends a secret', () => {
    assert.doesNotThrow(() => authenticateClient(client(null), undefined));
    assert.throws(() => authenticateClient(client(null), 'anything'), OAuthError);
  });
});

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
