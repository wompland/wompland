import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { stubContext } from '../testing.ts';
import { fetchTransformer } from './fetch.ts';

const url = { format: 'url', list: false, data: 'https://a.example/' } as never;

describe('fetch transformer', () => {
  it('returns the page as an HTML document at its final URL', async () => {
    const context = stubContext({
      'https://a.example/': { body: '<p>hi</p>', finalUrl: 'https://b.example/' },
    });
    const outputs = await fetchTransformer.run({ in: url }, { format: 'html' }, context);
    assert.deepEqual(outputs.out, {
      format: 'html',
      list: false,
      data: { url: 'https://b.example/', html: '<p>hi</p>' },
    });
  });

  it('returns the page as plain text when asked, and as HTML for blocks from before it could', async () => {
    const context = stubContext({ 'https://a.example/': 'a\tb' });
    assert.deepEqual((await fetchTransformer.run({ in: url }, { format: 'text' }, context)).out, {
      format: 'text',
      list: false,
      data: { url: 'https://a.example/', text: 'a\tb' },
    });
    assert.deepEqual(fetchTransformer.configSchema.parse({}), { format: 'html' });
    assert.equal(fetchTransformer.ports({ format: 'text' }).outputs.out?.format, 'text');
  });

  it('throws on an error status', async () => {
    await assert.rejects(
      fetchTransformer.run({ in: url }, { format: 'html' }, stubContext({})),
      /returned 404/,
    );
  });

  it('names the network error behind a failed request', async () => {
    const refused = new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED') });
    const context = { ...stubContext({}), fetch: () => Promise.reject(refused) };
    await assert.rejects(
      fetchTransformer.run({ in: url }, { format: 'html' }, context),
      /GET https:\/\/a.example\/ failed: connect ECONNREFUSED/,
    );
  });
});
