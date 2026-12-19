import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { decodeBody, readLimited, ResponseTooLarge } from './body.ts';

describe('readLimited', () => {
  it('reads a body up to the limit', async () => {
    assert.equal((await readLimited(new Response('four'), 4)).toString(), 'four');
  });

  it('refuses a body past the limit', async () => {
    await assert.rejects(readLimited(new Response('fives'), 4), ResponseTooLarge);
  });
});

describe('decodeBody', () => {
  const latin1 = (text: string) => Buffer.from(text, 'latin1');

  it('reads the charset from the content type', () => {
    assert.equal(decodeBody(latin1('caf\xe9'), 'text/html; charset=iso-8859-1'), 'café');
  });

  it('reads the charset from the XML declaration', () => {
    const xml = '<?xml version="1.0" encoding="ISO-8859-1"?><t>caf\xe9</t>';
    assert.match(decodeBody(latin1(xml), 'text/xml'), /café/);
  });

  it('falls back to UTF-8 for a charset it does not know', () => {
    assert.equal(decodeBody(Buffer.from('café'), 'text/html; charset=nonsense'), 'café');
  });
});
