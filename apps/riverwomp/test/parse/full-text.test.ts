import { expect, it } from 'vitest';

import { parseFeed } from '../../src/parse/feed.ts';
import { MAX_STORED_HTML_LENGTH } from '../../src/parse/limits.ts';

const itemOf = (body: string) =>
  parseFeed(body, { contentType: '', baseUrl: 'https://blog.example/' }).items[0]!;
const cdata = (html: string) => `<![CDATA[${html}]]>`;
const rss = (description: string, encoded: string) =>
  `<rss version="2.0"><channel><title>Blog</title><item><guid>1</guid>
    <description>${cdata(description)}</description>
    <content:encoded>${cdata(encoded)}</content:encoded></item></channel></rss>`;
const atom = (content: string, summary: string) =>
  `<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>1</id>
    <summary type="html">${cdata(summary)}</summary>
    <content type="html">${cdata(content)}</content></entry></feed>`;
const json = (item: object) =>
  JSON.stringify({ version: 'https://jsonfeed.org/version/1.1', items: [{ id: '1', ...item }] });

const FULL = '<p>All of it.</p><p>To the end.</p>';

it('keeps the full text of an RSS item beside its description', () => {
  expect(itemOf(rss('All of […]', FULL))).toMatchObject({
    description: 'All of […]',
    content: FULL,
  });
});

it.each([
  ['is empty', rss('Words', '')],
  ['shows nothing', rss('Words', '<p>&nbsp;</p>\n<br>')],
  ['has nothing that may stay', rss('Words', '<script>alert(1)</script>')],
  ['is the same', rss('Words', 'Words')],
])('has the description alone when the full text %s', (_when, body) => {
  const item = itemOf(body);
  expect(item.description).toBe('Words');
  expect(item).not.toHaveProperty('content');
});

it.each([
  ['Atom', atom(FULL, 'Short')],
  ['JSON Feed', json({ content_html: FULL, summary: 'Short' })],
  ['RSS without a description', rss('', FULL)],
])('has one text, the full one: %s', (_format, body) => {
  const item = itemOf(body);
  expect(item.description).toBe(FULL);
  expect(item).not.toHaveProperty('content');
});

it.each([
  ['Atom', atom('<p> </p>', 'Short')],
  ['JSON Feed', json({ content_html: '<p> </p>', summary: 'Short' })],
])('gives the summary for content that shows nothing: %s', (_format, body) => {
  expect(itemOf(body).content).toBe('Short');
});

it('takes pictures without words for the full text', () => {
  const pictures = '<img src="https://blog.example/1.png" />';
  expect(itemOf(rss('Words', pictures)).content).toBe(pictures);
  expect(itemOf(atom(pictures, 'Words'))).toMatchObject({ description: pictures });
  expect(itemOf(atom(pictures, 'Words'))).not.toHaveProperty('content');
});

it('sanitizes the full text, and resolves its addresses', () => {
  const encoded = '<p onclick="x()">Text <a href="/a">a</a><script>x()</script></p>';
  expect(itemOf(rss('Short', encoded)).content).toBe(
    '<p>Text <a href="https://blog.example/a">a</a></p>',
  );
});

it('keeps a full text past the limit as words, cut to it', () => {
  const { content } = itemOf(rss('Short', '<p>word</p>'.repeat(MAX_STORED_HTML_LENGTH / 4)));
  expect(content).toHaveLength(MAX_STORED_HTML_LENGTH);
  expect(content).not.toContain('<');
});
