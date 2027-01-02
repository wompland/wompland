import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { html } from 'hono/html';

import { pageShell, type PageProps } from './page-shell.ts';

const { assetUrl, page, script } = pageShell({ name: 'TestWomp', version: '1.2.3' });

async function rendered(props: Partial<PageProps> = {}): Promise<string> {
  return String(await page({ title: 'Lists', ...props }, html`<main>The lists</main>`));
}

describe('pageShell', () => {
  it('names the page, then the womp', async () => {
    assert.match(await rendered(), /<title>Lists · TestWomp<\/title>/);
  });

  it('escapes the title', async () => {
    assert.match(await rendered({ title: '<b>' }), /<title>&lt;b&gt; · TestWomp<\/title>/);
  });

  it('gives files an address that changes with each release', () => {
    assert.equal(assetUrl('reader.js'), '/assets/reader.js?v=1.2.3');
  });

  it('loads the style sheet, then what the page adds', async () => {
    const text = await rendered({ head: script('reader.js') });
    assert.match(
      text,
      /styles\.css\?v=1\.2\.3[\s\S]*src="\/assets\/reader\.js\?v=1\.2\.3"[\s\S]*<body/,
    );
  });

  it('leads from the logo to the homepage, or to the place the womp starts', async () => {
    assert.match(await rendered(), /<a href="\/" /);
    assert.match(await rendered({ home: '/account' }), /<a href="\/account" /);
  });

  it('puts each part in its place around the logo', async () => {
    const text = await rendered({
      skipLink: html`<i>skip</i>`,
      start: html`<i>start</i>`,
      header: html`<i>header</i>`,
    });
    assert.match(
      text,
      /skip<\/i>[\s\S]*<header[\s\S]*start<\/i>[\s\S]*alt="TestWomp"[\s\S]*header<\/i>[\s\S]*<\/header>[\s\S]*The lists/,
    );
  });

  it('adds attributes to the root', async () => {
    const text = await rendered({ rootAttributes: html`data-time-zone="UTC"` });
    assert.match(text, /<html lang="en" data-time-zone="UTC">/);
  });
});
