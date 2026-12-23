import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { feedsInOpml, NotOpmlError } from '../src/opml-import.ts';

const opml = (body: string) =>
  `<?xml version="1.0"?><opml version="2.0"><body>${body}</body></opml>`;

describe('an OPML file', () => {
  it('gives each feed once, in the innermost folder it is in', () => {
    const file = opml(`
      <outline text="News &amp; more">
        <outline text="Local"><outline text="A" xmlUrl="https://a.example/?x=1&amp;y=2"/></outline>
        <outline title="B" text="b" xmlUrl="https://b.example/"/>
      </outline>
      <outline xmlUrl="https://c.example/"/>
      <outline text="Again" xmlUrl="https://c.example/"/>
      <outline text="Not on the web" xmlUrl="file:///etc/passwd"/>`);
    assert.deepEqual(feedsInOpml(file), [
      { url: 'https://a.example/?x=1&y=2', title: 'A', folder: 'Local' },
      { url: 'https://b.example/', title: 'B', folder: 'News & more' },
      { url: 'https://c.example/', title: 'Again', folder: undefined },
    ]);
  });

  it('can have thousands of ampersands', () => {
    const feeds = Array.from(
      { length: 3000 },
      (_, i) => `<outline text="A &amp; B" xmlUrl="https://f${i}.example/"/>`,
    );
    const found = feedsInOpml(opml(feeds.join('')));
    assert.equal(found.length, 3000);
    assert.equal(found.at(-1)?.title, 'A & B');
  });

  it('cannot grow through entities of its own', () => {
    const many = `<!DOCTYPE opml [<!ENTITY a "aaaa">]>${opml('&a;'.repeat(100))}`;
    assert.throws(() => feedsInOpml(many), NotOpmlError);
  });

  it('is refused when it is something else', () => {
    for (const text of ['', 'hello', '<html><body></body></html>', '<opml><body>']) {
      assert.throws(() => feedsInOpml(text), NotOpmlError, text);
    }
  });
});
