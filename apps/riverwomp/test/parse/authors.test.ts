import { expect, it } from 'vitest';

import { parseFeed } from '../../src/parse/feed.ts';

const authorOf = (body: string) =>
  parseFeed(body, { contentType: '', baseUrl: 'https://blog.example/' }).items[0]?.author;
const rss = (item: string) =>
  `<rss version="2.0"><channel><title>Blog</title><item><guid>1</guid>${item}</item></channel></rss>`;
const atom = (entry: string, feed = '') =>
  `<feed xmlns="http://www.w3.org/2005/Atom">${feed}<entry><id>1</id>${entry}</entry></feed>`;
const json = (item: object, feed: object = {}) =>
  JSON.stringify({
    version: 'https://jsonfeed.org/version/1.1',
    ...feed,
    items: [{ id: '1', content_text: 'x', ...item }],
  });
const by = (name: string) => `<author><name>${name}</name></author>`;

it.each([
  ['<dc:creator>Ada Lovelace</dc:creator>', 'Ada Lovelace'],
  ['<dc:creator><![CDATA[Ada &amp; Bob]]></dc:creator>', 'Ada & Bob'],
  ['<dc:creator>Ren&#233;e O&#8217;Neil</dc:creator>', 'Renée O’Neil'],
  ['<dc:creator>Ada</dc:creator><dc:creator>Bob</dc:creator>', 'Ada, Bob'],
  ['<author>ada@example.com (Ada Lovelace)</author><dc:creator>ada</dc:creator>', 'ada'],
  ['<author>ada@example.com (Ada Lovelace)</author>', 'Ada Lovelace'],
  ['<author>ada@example.com(Ada Lovelace)</author>', 'Ada Lovelace'],
  ['<author>Ada Lovelace &lt;ada@example.com&gt;</author>', 'Ada Lovelace'],
  ['<author>Ada Lovelace (ada@example.com)</author>', 'Ada Lovelace'],
  ['<author>ada@example.com</author>', 'ada@example.com'],
  ['<author>@ada@social.example</author>', '@ada@social.example'],
  ['<author>Ada (the Countess)</author>', 'Ada (the Countess)'],
  ['<author>\n  Ada\n  Lovelace </author>', 'Ada Lovelace'],
  ['<author> </author>', undefined],
  ['', undefined],
])('reads the author of an RSS item: %s', (item, author) => {
  expect(authorOf(rss(item))).toBe(author);
});

it.each([
  ['its own', atom(by('Ada'), by('Bob')), 'Ada'],
  ['all of its own', atom(by('Ada') + by('Bob')), 'Ada, Bob'],
  ['those of the feed it came from', atom(`<source>${by('Ada')}</source>`, by('Bob')), 'Ada'],
  ['else the feed’s', atom('', by('Bob')), 'Bob'],
  ['none', atom(''), undefined],
])('reads the authors of an Atom entry: %s', (_which, body, author) => {
  expect(authorOf(body)).toBe(author);
});

it.each([
  ['its own', json({ authors: [{ name: 'Ada' }] }, { authors: [{ name: 'Bob' }] }), 'Ada'],
  ['the one of version 1', json({ author: { name: 'Ada' } }), 'Ada'],
  [
    'else the feed’s',
    json({ authors: [{ url: 'https://a.example/' }] }, { author: { name: 'Bob' } }),
    'Bob',
  ],
  ['none', json({ authors: 'Ada', author: 3 }), undefined],
])('reads the authors of a JSON Feed item: %s', (_which, body, author) => {
  expect(authorOf(body)).toBe(author);
});

it('cuts a line of authors that is too long', () => {
  const creators = `<dc:creator>${'x'.repeat(150)}</dc:creator><dc:creator>${'y'.repeat(150)}</dc:creator>`;
  expect(authorOf(rss(creators))).toMatch(/^x{150}, y{48}…$/);
});
