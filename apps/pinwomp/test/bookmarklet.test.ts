import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';

import { toolsPage } from '../src/ui/tools.ts';

/** The address that the bookmarklet opens on a page. */
async function openedOn(title: string, selection: string): Promise<URL> {
  const page = String(await toolsPage({ origin: 'https://pin.example', takesAgents: false }));
  const script = /href="javascript:([^"]+)"/.exec(page)?.[1] ?? assert.fail('No bookmarklet');
  let opened = '';
  runInNewContext(decodeURIComponent(script.replaceAll('&#39;', "'")), {
    URLSearchParams,
    document: { title, querySelector: () => null },
    location: { href: 'https://example.com/a?b=1&c=2' },
    getSelection: () => selection,
    open: (address: string) => (opened = address),
  });
  return new URL(opened);
}

describe('the bookmarklet', () => {
  it('opens the form with the page and the selected text', async () => {
    const { pathname, searchParams } = await openedOn('Fish & chips', 'Salt');
    assert.equal(pathname, '/pins/new');
    assert.deepEqual(Object.fromEntries(searchParams), {
      url: 'https://example.com/a?b=1&c=2',
      title: 'Fish & chips',
      description: 'Salt',
    });
  });

  it('opens an address that fits through sign-in, in any script', async () => {
    const { search, searchParams } = await openedOn('日'.repeat(60), 'я'.repeat(500));
    assert.ok(search.length <= 2001);
    assert.equal(searchParams.get('title'), '日'.repeat(60));
    assert.match(searchParams.get('description') ?? '', /^я{100,}$/);
  });
});
