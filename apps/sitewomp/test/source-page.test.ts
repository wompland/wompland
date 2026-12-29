import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { mentionIn } from '../src/webmentions/source-page.ts';

const TARGET = 'https://blog.example/2026/09/hello/';
const read = (html: string, address = 'https://www.grace.example/notes/1') =>
  mentionIn(html, address, (link) => link === TARGET);
const entry = (inside: string) => `<title>Notes</title><div class="h-entry">${inside}</div>`;

describe('a page that links to a post', () => {
  it('is a reply with its author, words and date', () => {
    const page = entry(`
      <a class="p-author h-card" href="/"><img src="me.jpg" alt=""> Grace Hopper</a>
      <a class="u-in-reply-to" href="${TARGET}">Hello</a>
      <div class="e-content"><p>I  agree
        with this.</p><p>One<br>two &lt;b&gt;</p><script>no()</script></div>
      <time class="dt-published" datetime="2026-09-02T10:00:00+02:00">yesterday</time>`);
    assert.deepEqual(read(page), {
      kind: 'reply',
      author: { name: 'Grace Hopper', url: 'https://www.grace.example/' },
      text: 'I agree with this.\n\nOne\ntwo <b>',
      published: '2026-09-02T08:00:00.000Z',
    });
  });

  it('cannot end the link to its author in Markdown', () => {
    const page = entry(
      `<a class="p-author h-card" href="https://e.example/)![](https://t.example/p.png">Eve</a>
       <a class="u-like-of" href="${TARGET}"></a>`,
    );
    assert.doesNotMatch(read(page)?.author.url ?? '(', /[()]/);
  });

  for (const [property, kind] of [
    ['u-like-of', 'like'],
    ['u-repost-of', 'repost'],
    ['u-bookmark-of', 'mention'],
  ]) {
    it(`is a ${kind} with ${property}`, () => {
      const page = entry(`<a class="${property}" href="${TARGET}">Hello</a>`);
      assert.equal(read(page)?.kind, kind);
    });
  }

  it('can name the post in a citation', () => {
    const cite = `<div class="u-in-reply-to h-cite"><a class="u-url p-name" href="${TARGET}">Hello</a></div>`;
    assert.equal(read(entry(`${cite}<p class="e-content">Yes</p>`))?.text, 'Yes');
  });

  it('is a mention by the name of the site when it says nothing else', () => {
    assert.deepEqual(read(`<title> Good  posts </title><a href="${TARGET}">one</a>`), {
      kind: 'mention',
      author: { name: 'grace.example', url: '' },
      text: 'Good posts',
      published: '',
    });
  });

  it('is read by the entry with the link, on a page with many', () => {
    const page =
      entry('<b class="p-author">Ada</b><p class="p-name">First</p>') +
      entry(`<b class="p-author">Lin</b><p class="p-name">Second</p><a href="${TARGET}">x</a>`);
    const mention = read(page);
    assert.deepEqual([mention?.author.name, mention?.text], ['Lin', 'Second']);
  });

  it('cannot give a script as the address of its author', () => {
    const page = entry(
      `<a class="p-author h-card" href="javascript:alert(1)">Eve</a><a href="${TARGET}">x</a>`,
    );
    assert.deepEqual(read(page)?.author, { name: 'Eve', url: '' });
  });

  it('cannot say a date that is still to come', () => {
    const page = entry(
      `<time class="dt-published" datetime="2999-01-01">x</time><a href="${TARGET}">x</a>`,
    );
    assert.equal(read(page)?.published, '');
  });

  it('gives only the start of a long text', () => {
    const page = entry(
      `<a class="u-in-reply-to" href="${TARGET}">x</a><p class="e-content">${'word '.repeat(5000)}</p>`,
    );
    assert.equal(read(page)?.text.length, 2000);
  });
});

it('a page that names the address without a link is no webmention', () => {
  assert.equal(read(`<p>${TARGET}</p>`), undefined);
});

describe('a page that is made to be slow', () => {
  const SIZE = 2 * 1024 * 1024;
  const fill = (part: string) => part.repeat(Math.floor(SIZE / part.length));
  const level = '<div class="h-entry"><p class="p-name e-content p-author">';
  const pages = {
    'deep elements': fill('<div>'),
    'items in items': (level.repeat(250) + 'word '.repeat(5000) + '</p></div>'.repeat(250)).repeat(
      15,
    ),
    'many links': fill(`<a class="u-in-reply-to h-cite" href="https://blog.example/">x</a>`),
    'a long base': `<base href="https://a.example/${'x'.repeat(SIZE / 2)}">${'<a href=x>x</a>'.repeat(60_000)}`,
    'tags that end nothing': fill('</p></i>'),
    'small names after a long text': `<div class="h-entry">文${'y'.repeat(SIZE / 2)}${'<b class=p-x>x</b>'.repeat(58_000)}`,
    'only spaces': `${entry(`<p class="p-name">${fill(' ')}</p>`)}`,
  };
  for (const [name, page] of Object.entries(pages)) {
    it(`does not hold up the others with ${name}`, () => {
      const start = performance.now();
      try {
        read(page);
      } catch {
        // It is refused.
      }
      const took = performance.now() - start;
      // It takes a tenth of this. A time that grows with the square of the size takes minutes.
      assert.ok(took < 5000, `it took ${Math.round(took)} ms`);
    });
  }
});
