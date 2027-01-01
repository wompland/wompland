import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Url } from '@wompland/domain';

import { pageDetails, pageDetailsReader } from '../src/page-details.ts';

describe('the details of a page', () => {
  it('are its own title and description, not that of a picture in it', () => {
    const html = `<head><title>Fish &amp;
      chips</title><meta name="Description" content=" All about it "></head>
      <svg><title>Logo</title></svg>`;
    assert.deepEqual(pageDetails(html), { title: 'Fish & chips', description: 'All about it' });
  });

  it('are blank when it has none, and cut when they are long', () => {
    assert.deepEqual(pageDetails('<p>Hi'), { title: '', description: '' });
    assert.equal(pageDetails(`<title>${'x'.repeat(999)}</title>`).title.length, 200);
  });

  it('are refused for a page that fails or is out of reach', async () => {
    const url = 'https://example.com/' as Url;
    const gone = pageDetailsReader(() => Promise.resolve(new Response('', { status: 410 })), 'x');
    await assert.rejects(gone(url), /error 410/);
    const down = pageDetailsReader(() => Promise.reject(new Error('ECONNREFUSED')), 'x');
    await assert.rejects(down(url), /could not be reached/);
  });
});
