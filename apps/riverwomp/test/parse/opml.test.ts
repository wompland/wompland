import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { flattenList, MAX_INCLUDES } from '../../src/parse/includes.ts';
import { parseOpml } from '../../src/parse/opml.ts';
import type { ParsedOpml } from '../../src/types.ts';

type Documents = ReadonlyMap<string, ParsedOpml>;
const loader = (documents: Documents) => async (url: string) => documents.get(url) ?? null;

const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');

const LIST = 'https://list.example/list.opml';
const feedsOf = async (xml: string, documents: Documents = new Map()) =>
  (await flattenList({ url: LIST, opml: parseOpml(xml) }, loader(documents))).outlines;

describe('parseOpml', () => {
  it('reads the iheartrss list, keeping the namespaced source:cloud head key', async () => {
    const xml = fixture('iheartrss.opml');
    expect(parseOpml(xml).head).toMatchObject({
      title: 'I ♥ RSS',
      ownerName: 'iheartrss.com',
      'source:cloud': 'https://rpc.rsscloud.io/pleaseNotify',
    });
    const outlines = await feedsOf(xml);
    expect(outlines).toHaveLength(120);
    expect(outlines[0]).toEqual({
      xmlUrl: 'https://www.bruggles.com/rss.xml',
      title: '(Br)andon R(uggles)',
      htmlUrl: 'https://www.bruggles.com/',
      description: 'A simple weblog from an ex-LinkedIn, ex-Meta Senior Software Engineer.',
    });
  });

  it('reads the pxlarea directory, which the server only returns for text/x-opml', async () => {
    const xml = fixture('pxlarea.opml');
    expect(parseOpml(xml).head.title).toBe('Pixel Area directory');
    const outlines = await feedsOf(xml);
    expect(outlines).toHaveLength(347);
    expect(outlines.at(-1)?.title).toBe('অযান্ত্রিক');
  });

  it('flattens nested outlines in document order and keeps the first copy of a URL', async () => {
    const xml = fixture('nested.opml');
    expect(parseOpml(xml).head).toEqual({
      title: 'Nested & duplicated',
      ownerName: 'Test',
    });
    const folders = [{ title: 'Category A', position: 0 }];
    expect(await feedsOf(xml)).toEqual([
      { xmlUrl: 'HTTP://Example.com/a.xml?b=1&a=2', title: 'Text only', folders },
      {
        xmlUrl: 'https://deep.example/feed',
        title: 'Deep title',
        htmlUrl: 'https://deep.example/',
        description: 'Deep one',
        folders,
      },
      { xmlUrl: 'https://untitled.example/rss', title: 'https://untitled.example/rss' },
    ]);
  });

  it('accepts an empty head and body', () => {
    expect(parseOpml('<opml version="2.0"><head/><body/></opml>')).toEqual({
      head: {},
      entries: [],
    });
  });

  it('throws when the document is not OPML', () => {
    expect(() => parseOpml('<!DOCTYPE html><html><body>Not here</body></html>')).toThrow(
      /not OPML/,
    );
    expect(() => parseOpml('<rss version="2.0"><channel/></rss>')).toThrow(/not OPML/);
    expect(() => parseOpml('')).toThrow();
  });
});

const doc = (body: string) =>
  `<opml version="2.0"><head><title>T</title></head><body>${body}</body></opml>`;
const feed = (name: string) => `<outline text="${name}" xmlUrl="https://f.example/${name}"/>`;
const include = (url: string, type = 'include') =>
  `<outline text="inc" type="${type}" url="${url}"/>`;
const names = (outlines: { xmlUrl: string }[]) =>
  outlines.map((o) => o.xmlUrl.replace('https://f.example/', ''));
const documents = (entries: Record<string, string>) =>
  new Map(Object.entries(entries).map(([url, xml]) => [url, parseOpml(xml)]));

describe('include outlines', () => {
  it('are read whatever the case of their type, and only with an http(s) url', () => {
    const opml = parseOpml(
      doc(
        include('https://a.example/a.opml', 'INCLUDE') +
          include('ftp://a.example/b.opml') +
          include('not a url'),
      ),
    );
    expect(opml.entries).toEqual([
      { kind: 'include', url: 'https://a.example/a.opml', folder: 'inc' },
    ]);
  });

  it('are also links to an OPML file, but not to anything else', () => {
    const { entries } = parseOpml(
      doc(
        include('https://a.example/a.opml', 'link') +
          include('B.OPML?v=1', 'Link') +
          include('https://a.example/', 'link') +
          include('https://a.example/page?next=c.opml', 'link') +
          include('ftp://a.example/d.opml', 'link') +
          include('https://a.example/e.opml', 'rss'),
      ),
      LIST,
    );
    expect(entries).toEqual([
      { kind: 'include', url: 'https://a.example/a.opml', folder: 'inc' },
      { kind: 'include', url: 'https://list.example/B.OPML?v=1', folder: 'inc' },
    ]);
  });

  it('are replaced in document order by the feeds they include, recursively', async () => {
    const xml = doc(
      feed('1') +
        `<outline text="folder" type="include" url="https://a.example/a.opml">${feed('2')}</outline>` +
        feed('5'),
    );
    const loaded = documents({
      'https://a.example/a.opml': doc(feed('3') + include('https://b.example/b.opml')),
      'https://b.example/b.opml': doc(feed('4') + feed('1')),
    });
    expect(names(await feedsOf(xml, loaded))).toEqual(['1', '3', '4', '2', '5']);
  });

  it('add nothing for a document that never loaded', async () => {
    const opml = parseOpml(doc(feed('1') + include('https://a.example/a.opml')));
    const flat = await flattenList({ url: LIST, opml }, loader(new Map()));
    expect(names(flat.outlines)).toEqual(['1']);
    expect(flat.included).toEqual(['https://a.example/a.opml']);
  });

  it('are loaded one at a time, in document order', async () => {
    const urls = ['a', 'b', 'c'].map((n) => `https://${n}.example/${n}.opml`);
    const order: string[] = [];
    let loading = 0;
    let mostAtOnce = 0;
    const opml = parseOpml(doc(urls.map((url) => include(url)).join('')));
    await flattenList({ url: LIST, opml }, async (url) => {
      order.push(url);
      mostAtOnce = Math.max(mostAtOnce, ++loading);
      await Promise.resolve();
      loading--;
      return null;
    });
    expect(order).toEqual(urls);
    expect(mostAtOnce).toBe(1);
  });

  it('stop three levels below the list', async () => {
    const chain = (n: number) => `https://c.example/${n}.opml`;
    const loaded = documents(
      Object.fromEntries(
        [1, 2, 3, 4].map((n) => [chain(n), doc(feed(`l${n}`) + include(chain(n + 1)))]),
      ),
    );
    const flat = await flattenList(
      { url: LIST, opml: parseOpml(doc(include(chain(1)))) },
      loader(loaded),
    );
    expect(names(flat.outlines)).toEqual(['l1', 'l2', 'l3']);
    expect(flat.skipped).toEqual([{ url: chain(4), reason: 'too deep' }]);
  });

  it(`read at most ${MAX_INCLUDES} documents per list, and skip the rest`, async () => {
    const url = (n: number) => `https://m.example/${n}.opml`;
    const all = Array.from({ length: MAX_INCLUDES + 2 }, (_, n) => url(n));
    const opml = parseOpml(doc(all.map((u) => include(u)).join('')));
    const loads: string[] = [];
    const flat = await flattenList({ url: LIST, opml }, async (u) => {
      loads.push(u);
      return null;
    });
    expect(loads).toEqual(all.slice(0, MAX_INCLUDES));
    expect(flat.skipped).toEqual(
      all.slice(MAX_INCLUDES).map((u) => ({ url: u, reason: 'over the limit' })),
    );
  });

  it('skip a list that includes itself, under any URL that parses to the same one', async () => {
    const opml = parseOpml(
      doc(feed('1') + include(LIST) + include('https://list.example:443/list.opml')),
    );
    const listUrl = 'https://LIST.example:443/list.opml';
    const flat = await flattenList({ url: listUrl, opml }, loader(new Map()));
    expect(flat.included).toEqual([]);
    expect(flat.skipped.map((s) => s.reason)).toEqual(['already included', 'already included']);
  });

  it('skip a loop through another document and keep its feeds', async () => {
    const a = 'https://a.example/a.opml';
    const opml = parseOpml(doc(include(a)));
    const flat = await flattenList(
      { url: LIST, opml },
      loader(documents({ [a]: doc(feed('a') + include(LIST) + include(a)) })),
    );
    expect(names(flat.outlines)).toEqual(['a']);
    expect(flat.skipped).toEqual([
      { url: LIST, reason: 'already included' },
      { url: a, reason: 'already included' },
    ]);
  });

  it('read a document included twice once, at its first place', async () => {
    const shared = 'https://s.example/s.opml';
    const opml = parseOpml(
      doc(include('https://a.example/a.opml') + include('https://b.example/b.opml')),
    );
    const loaded = documents({
      'https://a.example/a.opml': doc(feed('a') + include(shared)),
      'https://b.example/b.opml': doc(feed('b') + include(shared)),
      [shared]: doc(feed('s')),
    });
    const flat = await flattenList({ url: LIST, opml }, loader(loaded));
    expect(names(flat.outlines)).toEqual(['a', 's', 'b']);
    expect(flat.included).toEqual(['https://a.example/a.opml', shared, 'https://b.example/b.opml']);
  });

  it('resolve a relative url against the document that holds it', () => {
    const opml = parseOpml(
      doc(include('friends.opml') + include('//h.example/x.opml') + include('../up.opml')),
      'https://list.example/lists/main.opml',
    );
    expect(opml.entries).toEqual([
      { kind: 'include', url: 'https://list.example/lists/friends.opml', folder: 'inc' },
      { kind: 'include', url: 'https://h.example/x.opml', folder: 'inc' },
      { kind: 'include', url: 'https://list.example/up.opml', folder: 'inc' },
    ]);
  });

  it('drop a relative url that resolves to something other than http(s)', () => {
    const opml = parseOpml(doc(include('friends.opml')), 'ftp://list.example/l.opml');
    expect(opml.entries).toEqual([]);
  });
});
