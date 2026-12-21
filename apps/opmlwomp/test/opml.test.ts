import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Url } from '@wompland/domain';

import type { OpmlList } from '../src/opml/opml-list.ts';
import { NotOpmlError, readOpml } from '../src/opml/read-opml.ts';
import { writeOpml } from '../src/opml/write-opml.ts';

const url = (text: string) => text as Url;
const EMPTY: OpmlList = { title: 'L', subscriptions: [], includes: [], folders: [] };
const dates = { created: new Date(0), modified: new Date(86_400_000) };

describe('writeOpml', () => {
  it('gives back every list it wrote, whatever the titles hold', () => {
    const list = {
      title: 'Tom & "Ann" <3',
      subscriptions: [
        { title: 'Ünï & <b>"x"</b> \'y\' 🎉', feedUrl: url('https://a.example/f?a=1&b=2') },
        { title: 'B', feedUrl: url('https://b.example/'), siteUrl: url('https://b.example/home') },
      ],
      includes: [
        { title: 'Ann\'s <"list"> & co', url: url('https://lists.example/a.opml?x=1&y=2') },
        { title: 'B', url: url('https://lists.example/b') },
      ],
      folders: [
        {
          title: 'Dave\'s <"Feeds"> & more',
          subscriptions: [
            { title: 'C', feedUrl: url('https://c.example/'), description: '"Quoted" &amp; <b>' },
          ],
        },
      ],
    };
    assert.deepEqual(readOpml(writeOpml(list, dates)), list);
  });

  it('writes an empty list, with its dates', () => {
    const xml = writeOpml({ ...EMPTY, title: 'Empty' }, dates);
    assert.match(xml, /<dateModified>Fri, 02 Jan 1970 00:00:00 GMT<\/dateModified>/);
    assert.deepEqual(readOpml(xml).subscriptions, []);
  });

  it('names the cloud server only when there is one', () => {
    const pleaseNotifyUrl = 'https://cloud.example/pleaseNotify?a&b';
    assert.match(
      writeOpml(EMPTY, { ...dates, pleaseNotifyUrl }),
      /<source:cloud>https:\/\/cloud\.example\/pleaseNotify\?a&amp;b<\/source:cloud>/,
    );
    assert.doesNotMatch(writeOpml(EMPTY, dates), /source:cloud/);
  });

  it('writes loose feeds, then included lists as OPML 2.0 does, then folders', () => {
    const feed = { title: 'A', feedUrl: url('https://a.example/') };
    const xml = writeOpml(
      {
        title: 'L',
        subscriptions: [feed],
        includes: [{ title: 'I', url: url('https://lists.example/i') }],
        folders: [{ title: 'F', subscriptions: [feed] }],
      },
      dates,
    );
    const outlines = xml.split('\n').flatMap((line) => /<outline.*>/.exec(line)?.[0] ?? []);
    const written = '<outline type="rss" text="A" title="A" xmlUrl="https://a.example/"/>';
    assert.deepEqual(outlines, [
      written,
      '<outline type="include" text="I" title="I" url="https://lists.example/i"/>',
      '<outline text="F" title="F">',
      written,
    ]);
  });

  it('leaves out characters XML cannot hold', () => {
    const xml = writeOpml({ ...EMPTY, title: 'a\0b\x1Bc\uD800' }, dates);
    assert.match(xml, /<title>abc\uFFFD<\/title>/);
  });
});

describe('readOpml', () => {
  it('reads feeds from any depth, and attribute names in any case', () => {
    const { title, subscriptions, folders } = readOpml(`<?xml version="1.0"?><opml version="1.0">
      <head><title>Mine</title></head><body>
        <outline text="Folder"><outline text="A" xmlUrl="https://a.example/rss"/></outline>
        <outline title="B" text="b" xmlurl="https://b.example/rss" htmlurl="https://b.example/"/>
        <outline xmlUrl="https://c.example/rss"/>
      </body></opml>`);
    assert.equal(title, 'Mine');
    assert.deepEqual(folders, [
      { title: 'Folder', subscriptions: [{ title: 'A', feedUrl: 'https://a.example/rss' }] },
    ]);
    assert.deepEqual(subscriptions, [
      { title: 'B', feedUrl: 'https://b.example/rss', siteUrl: 'https://b.example/' },
      { title: 'c.example', feedUrl: 'https://c.example/rss' },
    ]);
  });

  it('leaves out feeds and sites that are not web addresses', () => {
    const { subscriptions } = readOpml(`<opml><body>
      <outline text="X" xmlUrl="javascript:alert(1)"/>
      <outline text="A" xmlUrl="https://a.example/rss" htmlUrl="javascript:alert(1)"/>
    </body></opml>`);
    assert.deepEqual(subscriptions, [{ title: 'A', feedUrl: 'https://a.example/rss' }]);
  });

  /** Each folder's title and the titles of its feeds, with those in none under ''. */
  const arrangement = (body: string) => {
    const { subscriptions, folders } = readOpml(
      `<opml xmlns:frss="https://freshrss.org/opml"><body>${body}</body></opml>`,
    );
    return Object.fromEntries(
      [{ title: '', subscriptions }, ...folders].map((folder) => [
        folder.title,
        folder.subscriptions.map(({ title }) => title),
      ]),
    );
  };
  const feed = (name: string, inside = '') =>
    `<outline text="${name}" xmlUrl="https://${name}.example/">${inside}</outline>`;

  it('reads what FreshRSS exports', () => {
    const { includes, folders } = readOpml(`<?xml version="1.0" encoding="UTF-8"?>
      <opml xmlns:frss="https://freshrss.org/opml" version="2.0">
        <head><title>FreshRSS</title></head>
        <body>
          <outline text="Ann's Feeds">
            <outline text="A" type="rss" xmlUrl="https://a.example/rss" htmlUrl="https://a.example/" description="It's  a&#10;blog"/>
          </outline>
          <outline text="Videos" frss:opmlUrl="https://lists.example/videos">
            <outline text="V" type="rss" xmlUrl="https://v.example/rss"/>
          </outline>
        </body></opml>`);
    assert.deepEqual(folders, [
      {
        title: "Ann's Feeds",
        subscriptions: [
          {
            title: 'A',
            feedUrl: 'https://a.example/rss',
            siteUrl: 'https://a.example/',
            description: "It's a blog",
          },
        ],
      },
    ]);
    assert.deepEqual(includes, [{ title: 'Videos', url: 'https://lists.example/videos' }]);
  });

  it('puts a feed in its innermost folder that has a title', () => {
    const body = `<outline text="Outer">${feed('a')}<outline text="Inner">${feed('b')}</outline>
      <outline>${feed('c')}</outline>${feed('d', feed('e'))}</outline>`;
    assert.deepEqual(arrangement(body), { '': [], Outer: ['a', 'c', 'd', 'e'], Inner: ['b'] });
  });

  it('merges folders that share a title, and leaves out those with nothing in them', () => {
    const body = `<outline text="F">${feed('a')}</outline><outline text="Empty"/>
      <outline text="f">${feed('b')}</outline><outline text="F">${feed('c')}</outline>`;
    assert.deepEqual(arrangement(body), { '': [], F: ['a', 'c'], f: ['b'] });
  });

  it('keeps only the first of a repeated feed', () => {
    const body = `<outline text="F">${feed('a')}</outline>${feed('a')}<outline text="G">${feed('a')}</outline>`;
    assert.deepEqual(arrangement(body), { '': [], F: ['a'] });
  });

  it('takes no included list or link for a folder', () => {
    const body = ['include', 'link'].map(
      (type) =>
        `<outline text="${type}" type="${type}" url="https://x.example/">${feed(type)}</outline>`,
    );
    assert.deepEqual(arrangement(`<outline text="F">${body.join('')}</outline>`), {
      '': [],
      F: ['include', 'link'],
    });
  });

  const includesIn = (body: string) =>
    readOpml(`<opml xmlns:frss="https://freshrss.org/opml"><body>${body}</body></opml>`).includes;

  it('includes a list from any depth, and names an untitled one after its host', () => {
    const body = `<outline text="F"><outline text="G">
        <outline type="Include" title="A" text="a" url="https://a.example/list?x=1"/>
      </outline></outline>
      <outline type="include" url="https://b.example/"/>`;
    assert.deepEqual(includesIn(body), [
      { title: 'A', url: 'https://a.example/list?x=1' },
      { title: 'b.example', url: 'https://b.example/' },
    ]);
  });

  it('includes a linked list only when its path ends in .opml', () => {
    const link = (address: string) => `<outline type="LINK" text="L" url="${address}"/>`;
    const body = [
      'https://x.example/a.OPML?v=1',
      'https://x.example/page',
      'https://x.example/?file=a.opml',
      'https://x.example/#a.opml',
    ].map(link);
    assert.deepEqual(includesIn(body.join('')), [
      { title: 'L', url: 'https://x.example/a.OPML?v=1' },
    ]);
  });

  it('keeps only the first of a repeated list', () => {
    const body = `<outline text="First" frss:opmlUrl="https://x.example/a"/>
      <outline type="include" text="Second" url="https://X.example/a"/>`;
    assert.deepEqual(includesIn(body), [{ title: 'First', url: 'https://x.example/a' }]);
  });

  it('includes nothing from an address that is not on the web', () => {
    const body = `<outline type="include" text="I" url="javascript:alert(1)"/>
      <outline type="link" text="L" url="file:///a.opml"/><outline type="include" text="N"/>
      <outline text="F" frss:opmlUrl="javascript:alert(1)">${feed('a')}</outline>`;
    assert.deepEqual(includesIn(body), []);
    assert.deepEqual(arrangement(body), { '': [], F: ['a'] });
  });

  it('keeps a feed that is also in a folder FreshRSS fills', () => {
    const body = `<outline text="V" frss:opmlUrl="https://x.example/a">${feed('a')}${feed('b')}</outline>${feed('a')}`;
    const { subscriptions, folders } = readOpml(
      `<opml xmlns:frss="https://freshrss.org/opml"><body>${body}</body></opml>`,
    );
    assert.deepEqual(subscriptions, [{ title: 'a', feedUrl: 'https://a.example/' }]);
    assert.deepEqual(folders, []);
  });

  for (const text of ['', 'hello', '<html><body></body></html>', '<opml', '{"a":1}']) {
    it(`refuses ${JSON.stringify(text)}`, () => assert.throws(() => readOpml(text), NotOpmlError));
  }
});
