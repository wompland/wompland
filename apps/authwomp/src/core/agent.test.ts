import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isAgentAddress, isAgentRedirect, parseAgentDocument } from './agent.ts';
import type { Client } from './client.ts';
import type { ClientId } from './ids.ts';

const ID = 'https://claude.example/oauth/client.json' as ClientId;

function documentWith(changes: Record<string, unknown> = {}): string {
  return JSON.stringify({
    client_id: ID,
    client_name: 'Claude',
    redirect_uris: ['https://claude.example/callback'],
    token_endpoint_auth_method: 'none',
    ...changes,
  });
}

describe('reading the document of an agent', () => {
  it('takes its name and redirect URIs, on its own site or on the person’s computer', () => {
    const redirect_uris = ['https://claude.example/callback', 'http://127.0.0.1/callback'];
    assert.deepEqual(parseAgentDocument(documentWith({ redirect_uris }), ID), {
      name: 'Claude',
      redirectUris: redirect_uris,
    });
  });

  const refused: [string, Record<string, unknown>][] = [
    ['for another client id', { client_id: `${ID}?` }],
    ['with a redirect URI on another site', { redirect_uris: ['https://evil.example/callback'] }],
    ['with an unencrypted redirect URI', { redirect_uris: ['http://claude.example/callback'] }],
    ['without a redirect URI', { redirect_uris: [] }],
    ['with a name that hides something', { client_name: 'Clau\u200bde' }],
    ['of an app that proves who it is', { token_endpoint_auth_method: 'private_key_jwt' }],
    ['of an app with keys', { jwks: { keys: [] } }],
  ];
  for (const [what, changes] of refused) {
    it(`refuses one ${what}`, () => {
      assert.throws(() => parseAgentDocument(documentWith(changes), ID));
    });
  }
});

describe('the address of an agent', () => {
  it('is the full address of its document', () => {
    assert.equal(isAgentAddress(ID), true);
    const refused = [
      '',
      'claude',
      'https://claude.example',
      'https://claude.example/',
      ` ${ID}`,
      `${ID}#a`,
      `${ID}#`,
      'https://ada@claude.example/client.json',
      'https://claude.example/a/../client.json',
      'https://claude.example/your account is locked',
      'http://a.example/b',
      'javascript:alert(1)',
    ];
    for (const text of refused) assert.equal(isAgentAddress(text), false, text);
  });
});

describe('where an agent may send people back to', () => {
  const agent = {
    redirectUris: ['https://claude.example/callback', 'http://localhost/callback'],
  } as Client;
  const cases: [string, boolean][] = [
    ['https://claude.example/callback', true],
    ['http://localhost/callback', true],
    ['http://localhost:51234/callback', true],
    ['http://localhost:51234/other', false],
    ['http://127.0.0.1:51234/callback', false],
    ['http://localhost.evil.example:51234/callback', false],
    ['http://ada@localhost:51234/callback', false],
    ['https://claude.example:8443/callback', false],
  ];
  for (const [uri, expected] of cases) {
    it(`${expected ? 'allows' : 'refuses'} ${uri}`, () => {
      assert.equal(isAgentRedirect(agent, uri), expected);
    });
  }
});
