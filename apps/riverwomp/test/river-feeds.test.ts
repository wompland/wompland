import { headerSignIn } from '@wompland/oidc-client/testing';
import { beforeEach, expect, it } from 'vitest';

import { parseFeed } from '../src/parse/feed.ts';
import { escapeHtml } from '../src/parse/html.ts';
import { parseOpml } from '../src/parse/opml.ts';
import { flattenList } from '../src/parse/includes.ts';
import { openStore, type Store } from '../src/db/store.ts';
import { ago, setup } from './support/http-app.ts';
import { ada, bob, draft } from './support/private-river.ts';
import { RiverReader } from './support/river-reader.ts';

const LIST = 'https://lists.example/list.opml';
const INCLUDE = 'https://lists.example/friends.opml';
const DEEPER = 'https://lists.example/deeper.opml';
const PUBLIC = 'https://lists.example/public.opml';
const A = 'https://a.example/feed.xml';
const B = 'https://b.example/feed.xml';

let store: Store;
let reader: RiverReader;

beforeEach(() => {
  store = openStore(':memory:');
  const { id } = store.rivers.create(ada, draft('mine', LIST, true));
  store.rivers.create(bob, draft('open', PUBLIC));
  store.lists.sync([LIST, PUBLIC], ago(1));
  reader = new RiverReader(setup({ store, signIn: headerSignIn }).app, id);
});

const feed = (url: string) => `<outline text="Mine" xmlUrl="${url}"/>`;
const folder = (title: string, inside: string) => `<outline text="${title}">${inside}</outline>`;
const include = (url: string) => `<outline text="Friends" type="include" url="${url}"/>`;

/** Reads a list and what it includes, as the poller does. */
async function readList(url: string, body: string, documents: Record<string, string> = {}) {
  const opml = (inside: string) => parseOpml(`<opml version="2.0"><body>${inside}</body></opml>`);
  const list = opml(body);
  const { outlines, included } = await flattenList({ url, opml: list }, (address) =>
    Promise.resolve(documents[address] === undefined ? null : opml(documents[address])),
  );
  store.lists.recordFetched(url, { ...list, outlines }, ago(0));
  for (const address of included)
    store.includes.record(
      url,
      { url: address, kind: 'fetched', opml: opml(documents[address] ?? '') },
      ago(0),
    );
}

it('says that a list was not read yet', async () => {
  expect(await reader.feeds()).toEqual({ checkedAt: null, error: null, feeds: [] });
});

it('gives each feed once, with every folder that has it and the include that put it there', async () => {
  const body = feed(A) + folder('Tech', feed(A) + feed(A)) + include(INCLUDE);
  await readList(LIST, body, { [INCLUDE]: include(DEEPER), [DEEPER]: feed(A) + feed(B) });
  const friends = { title: 'Friends', includedFrom: INCLUDE };
  expect(await reader.feeds()).toEqual({
    checkedAt: expect.stringMatching(/Z$/),
    error: null,
    feeds: [
      {
        id: expect.any(Number),
        url: A,
        formerUrls: [],
        title: 'Mine',
        siteUrl: null,
        folders: [{ title: 'Tech', includedFrom: null }, friends],
        error: null,
      },
      expect.objectContaining({ url: B, folders: [friends] }),
    ],
  });
});

it('gives the feeds of the last good reading when a list cannot be read', async () => {
  await readList(LIST, feed(A));
  store.lists.recordError(LIST, { message: 'HTTP 500', now: ago(0) });
  const { error, feeds } = await reader.feeds();
  expect(error).toContain('HTTP 500');
  expect(feeds).toHaveLength(1);
});

it('gives one feed for two spellings of an address, and only its posts', async () => {
  const other = 'https://A.example/feed.xml';
  await readList(LIST, feed(A) + feed(other));
  for (const url of [A, other])
    store.feeds.recordFetched(
      url,
      { items: [{ guid: url, title: url, pubDate: ago(1) }] },
      { now: ago(0), nextCheckAt: ago(0), oldestAllowed: ago(24) },
    );
  const { feeds } = await reader.feeds();
  expect(feeds.map(({ url }) => url)).toEqual([A]);
  await reader.read();
  expect([...reader.posts.values()].map(({ feedId }) => feedId)).toEqual([feeds[0]?.id]);
});

it('keeps the folders of a feed that moved, and says where it was', async () => {
  await readList(LIST, folder('Tech', feed(A)));
  store.feedAliases.move(A, B, new Set());
  expect((await reader.feeds()).feeds).toMatchObject([
    { url: B, formerUrls: [A], folders: [{ title: 'Tech', includedFrom: null }] },
  ]);
});

it('tells nobody of an old address that only someone else’s private list named', async () => {
  await readList(LIST, feed(A));
  await readList(PUBLIC, feed(B));
  store.feedAliases.move(A, B, new Set());
  await readList(LIST, feed(B));
  expect((await reader.feeds()).feeds).toMatchObject([{ url: B, formerUrls: [] }]);
  await readList(PUBLIC, feed(A) + feed(B));
  store.feedAliases.publish([A]);
  expect((await reader.feeds()).feeds).toMatchObject([{ url: B, formerUrls: [A] }]);
});

/** A feed whose own title, post title and author are `text`, with its markup, in each format. */
const FORMATS: Record<string, (text: string) => string> = {
  RSS: (text) => rssOf(escapeHtml(text)),
  'RSS in CDATA': (text) => rssOf(`<![CDATA[${text}]]>`),
  Atom: (text) => atomOf(escapeHtml(text)),
  'JSON Feed': (text) =>
    JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: text,
      items: [{ id: '1', title: text, content_text: 'x', authors: [{ name: text }] }],
    }),
};
const rssOf = (text: string) =>
  `<rss version="2.0"><channel><title>${text}</title>
   <item><guid>1</guid><title>${text}</title><author>${text}</author></item></channel></rss>`;
const atomOf = (text: string) =>
  `<feed xmlns="http://www.w3.org/2005/Atom"><title type="html">${text}</title>
   <entry><id>1</id><title type="html">${text}</title><author><name>${text}</name></author></entry></feed>`;

it.each(Object.keys(FORMATS))('gives titles and authors as plain text, from %s', async (format) => {
  const body = FORMATS[format]!('Q&A <b>now</b> &amp; later, about &amp;lt;br&amp;gt;');
  await readList(LIST, feed(A));
  store.feeds.recordFetched(A, parseFeed(body, { contentType: '', baseUrl: A }), {
    now: ago(0),
    nextCheckAt: ago(0),
    oldestAllowed: ago(24),
  });
  await reader.read();
  const plain = 'Q&A now & later, about &lt;br&gt;';
  expect((await reader.feeds()).feeds).toMatchObject([{ title: plain }]);
  expect([...reader.posts.values()]).toMatchObject([{ title: plain, author: plain }]);
});

it('gives the titles that only the list has as plain text too', async () => {
  const text = 'Q&amp;amp;A &lt;b&gt;now&lt;/b&gt;';
  await readList(LIST, `<outline text="${text}"><outline text="${text}" xmlUrl="${A}"/></outline>`);
  expect((await reader.feeds()).feeds).toMatchObject([
    { title: 'Q&A now', folders: [{ title: 'Q&A now' }] },
  ]);
});
