import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { InvalidDocumentError, isSameName, parseClientDocument } from './client-document.ts';
import type { ClientId } from './ids.ts';

const source = { clientId: 'river' as ClientId, origin: 'https://river.example' };

const DOCUMENT = {
  client_id: 'river',
  client_name: 'RiverWomp',
  client_uri: 'https://river.example/',
  logo_uri: 'https://river.example/favicon.svg',
  redirect_uris: ['https://river.example/auth/callback'],
  scope: 'openid profile email opmlwomp.titles.read',
};

/** From RFC 7517, appendix A.1. */
const KEY = {
  kty: 'EC',
  crv: 'P-256',
  x: 'MKBCTNIcKUSDii11ySs3526iDZ8AiTo7Tu6KPAqv7D4',
  y: '4Etl6SRW2YiLUrN5vfvVHuhp7x8PxltmWWlbbM4IFyM',
};

const parse = (fields: object) =>
  parseClientDocument(JSON.stringify({ ...DOCUMENT, ...fields }), source);

describe('reading a document', () => {
  it('gives what the app asks for', () => {
    assert.deepEqual(parse({ scope: 'openid offline_access', wompland_api: 'riverwomp' }), {
      name: 'RiverWomp',
      homeUrl: 'https://river.example/',
      logoUrl: 'https://river.example/favicon.svg',
      redirectUris: ['https://river.example/auth/callback'],
      scopes: ['openid'],
      connects: true,
      keys: [],
      api: 'riverwomp',
    });
  });

  it('ignores fields it does not know, and needs no logo or API', () => {
    const request = parse({ logo_uri: undefined, new_field: 1 });
    assert.equal(request.logoUrl, undefined);
    assert.equal(request.api, undefined);
  });

  it('names each key by its thumbprint, and leaves out other kinds and repeats', () => {
    const rsa = { kty: 'RSA', n: 'x', e: 'AQAB' };
    const { keys } = parse({ jwks: { keys: [rsa, { ...KEY, kid: 'mine' }, KEY] } });
    const kid = 'cn-I_WNMClehiVp51i_0VpOENW1upEerA8sEam5hn-s';
    assert.deepEqual(keys, [{ kid, x: KEY.x, y: KEY.y }]);
  });

  const refusals: [string, object, RegExp][] = [
    ['another client id', { client_id: 'opml' }, /another client id, opml/],
    ['a home page elsewhere', { client_uri: 'https://evil.example/' }, /not on https:\/\/river/],
    ['a logo elsewhere', { logo_uri: 'https://evil.example/x.svg' }, /not on/],
    ['a logo that is a script', { logo_uri: 'javascript:alert(1)' }, /not on/],
    ['a callback elsewhere', { redirect_uris: ['https://evil.example/cb'] }, /not on/],
    ['a callback on another port', { redirect_uris: ['https://river.example:8443/'] }, /not on/],
    ['a callback over http', { redirect_uris: ['http://river.example/auth/callback'] }, /not on/],
    ['a logo in a blob', { logo_uri: 'blob:https://river.example/x' }, /not on/],
    ['a name and password', { client_uri: 'https://a:b@river.example/' }, /not on/],
    ['a fragment', { redirect_uris: ['https://river.example/auth#x'] }, /fragment/],
    ['a dotted path', { redirect_uris: ['https://river.example/a/../b'] }, /not written in full/],
    ['no callback', { redirect_uris: [] }, /redirect_uris/],
    ['a missing field', { client_uri: undefined }, /client_uri/],
    ['a field of the wrong type', { scope: ['openid'] }, /scope/],
    ['an empty name', { client_name: ' ' }, /name/],
    ['a name with invisible characters', { client_name: 'River\u200BWomp' }, /name/],
    ['a name with a variation selector', { client_name: 'RiverWomp\uFE0F' }, /name/],
    ['a name with a blank letter', { client_name: 'RiverWomp\u3164' }, /name/],
    ['a name with a blank braille pattern', { client_name: 'RiverWomp\u2800' }, /name/],
    ['the private half of a key', { jwks: { keys: [{ ...KEY, d: 'x' }] } }, /private key/],
    ['a shared key', { jwks: { keys: [{ kty: 'oct', k: 'x' }] } }, /private key/],
    ['a key that is not on the curve', { jwks: { keys: [{ ...KEY, x: KEY.y }] } }, /key in it/],
    ['a scope with a quote', { scope: 'openid "x"' }, /characters/],
  ];
  for (const [what, fields, message] of refusals) {
    it(`refuses ${what}`, () => {
      assert.throws(
        () => parse(fields),
        (error) => error instanceof InvalidDocumentError && message.test(error.message),
      );
    });
  }

  it('refuses what is not a JSON object', () => {
    for (const text of ['', '<html>', 'null', '[]', '"x"']) {
      assert.throws(() => parseClientDocument(text, source), InvalidDocumentError);
    }
  });
});

describe('names that look the same', () => {
  it('ignores case and compatibility forms', () => {
    assert.ok(isSameName('RiverWomp', 'riverwomp'));
    assert.ok(isSameName('RiverWomp', 'RiverWomp'));
    assert.ok(!isSameName('RiverWomp', 'RiverWomp 2'));
  });
});
