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
    const outputs = await fetchTransformer.run({ in: url }, {}, context);
    assert.deepEqual(outputs.out, {
      format: 'html',
      list: false,
      data: { url: 'https://b.example/', html: '<p>hi</p>' },
    });
  });

  it('throws on an error status', async () => {
    await assert.rejects(fetchTransformer.run({ in: url }, {}, stubContext({})), /returned 404/);
  });

  it('names the network error behind a failed request', async () => {
    const refused = new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED') });
    const context = { ...stubContext({}), fetch: () => Promise.reject(refused) };
    await assert.rejects(
      fetchTransformer.run({ in: url }, {}, context),
      /GET https:\/\/a.example\/ failed: connect ECONNREFUSED/,
    );
  });
});
