import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { parseFeed } from '../../src/parse/feed.ts';

const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const rssSource = {
  contentType: 'application/rss+xml',
  baseUrl: 'https://edge.example/feed.xml',
};

function rssWithItem(itemXml: string): string {
  return `<rss version="2.0"><channel><title>t</title>${itemXml}</channel></rss>`;
}

function itemDate(pubDate: string): string | undefined {
  return parseFeed(
    rssWithItem(`<item><guid>g</guid><pubDate>${pubDate}</pubDate></item>`),
    rssSource,
  ).items[0]?.pubDate;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-12T12:00:00.000Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('parseFeed edge cases', () => {
  const edge = () => parseFeed(fixture('edge-cases.xml'), rssSource);

  it('cleans the feed title and resolves the feed link', () => {
    expect(edge()).toMatchObject({
      title: 'Edge cases',
      link: 'https://edge.example/blog/',
    });
  });

  it('builds an https rssCloud URL for port 443', () => {
    expect(edge().cloud).toEqual({
      url: 'https://cloud.example/notify',
      protocol: 'xml-rpc',
    });
  });

  it('leaves the title out of a titleless item and resolves its relative links', () => {
    const item = edge().items[0];
    expect(item?.title).toBeUndefined();
    expect(item?.link).toBe('https://edge.example/notes/1');
    expect(item?.guid).toBe('https://edge.example/notes/1');
    expect(item?.description).toBe(
      'A microblog post with no title, a <a href="https://edge.example/notes/1">relative link</a> and an <img src="https://edge.example/notes/pic.png" />.',
    );
  });

  it('leaves an unparseable date out instead of using the current time', () => {
    expect(edge().items[0]?.pubDate).toBeUndefined();
  });

  it('strips scripts, handlers and javascript: links, and hashes a guid when there is no id or link', () => {
    const item = edge().items[1];
    expect(item?.title).toBeUndefined();
    expect(item?.description).toBe('<p>Hi</p><a>bad</a>');
    const hash = createHash('sha256').update('\n<p>Hi</p><a>bad</a>').digest('hex');
    expect(item?.guid).toBe(hash);
    expect(item?.pubDate).toBe('2026-11-07T14:30:00.000Z');
  });

  it('decodes entities in titles, falls back to content:encoded, and keeps the enclosure', () => {
    expect(edge().items[2]).toEqual({
      guid: 'tag:edge.example,2026:3',
      title: 'It’s formatted &amp; encoded',
      description: '<p>Only content:encoded</p>',
      pubDate: '2026-11-06T10:00:00.000Z',
      enclosure: {
        url: 'https://edge.example/audio/ep3.mp3',
        type: 'audio/mpeg',
        length: 12345,
      },
    });
  });

  it('drops a date more than a day in the future and uses a permalink guid as the link', () => {
    expect(edge().items[3]).toEqual({
      guid: 'https://edge.example/permalink/4',
      title: 'From the future',
      link: 'https://edge.example/permalink/4',
    });
  });

  it.each([
    ['Wed, 11 Nov 2026 18:55:07 GMT', '2026-11-11T18:55:07.000Z'],
    ['Wed, 11 Nov 2026 18:55:07 +0000', '2026-11-11T18:55:07.000Z'],
    ['11 Nov 2026 13:55:07 -0500', '2026-11-11T18:55:07.000Z'],
    ['Wed, 11 Nov 2026 13:55 EST', '2026-11-11T18:55:00.000Z'],
    ['Wed, 11 Nov 26 10:55:07 PST', '2026-11-11T18:55:07.000Z'],
    ['Wed, 11 Nov 2026 20:55:07 GMT+2', '2026-11-11T18:55:07.000Z'],
    ['Wednesday, 11 November 2026 18:55:07 UT', '2026-11-11T18:55:07.000Z'],
    ['2026-11-11T18:55:07Z', '2026-11-11T18:55:07.000Z'],
    ['2026-11-11T19:55:07.5+01:00', '2026-11-11T18:55:07.500Z'],
    ['2026-11-11', '2026-11-11T00:00:00.000Z'],
    ['2026-11-12T23:00:00Z', '2026-11-12T23:00:00.000Z'],
  ])('parses the date %s', (input, expected) => {
    expect(itemDate(input)).toBe(expected);
  });

  it.each([
    '',
    'yesterday',
    '1',
    'Wed, 31 Feb 2026 10:00:00 GMT',
    'Wed, 11 Nov 2026 25:00:00 GMT',
    '2026-11-11T10:00:00 XYZ',
    'Fri, 14 Nov 2026 12:00:00 GMT',
  ])('leaves the date %j out', (input) => {
    expect(itemDate(input)).toBeUndefined();
  });
});

describe('parseFeed WebSub links', () => {
  it('reads hub and self from the HTTP Link header when the document has none', () => {
    const feed = parseFeed(fixture('no-hub-atom.xml'), {
      contentType: 'application/atom+xml',
      baseUrl: 'https://atom.example/feed.atom',
      linkHeader: '<https://hub.example/>; rel="hub", </feed.atom>; rel="self alternate"',
    });
    expect(feed).toMatchObject({
      hub: 'https://hub.example/',
      self: 'https://atom.example/feed.atom',
    });
  });

  it('reads Atom link rel=hub and rel=self', () => {
    const atom =
      '<feed xmlns="http://www.w3.org/2005/Atom"><title>t</title><link rel="hub" href="https://pubsubhubbub.appspot.com/"/>' +
      '<link rel="self" href="https://atom.example/feed"/><link href="https://atom.example/"/></feed>';
    const feed = parseFeed(atom, {
      contentType: 'application/atom+xml',
      baseUrl: 'https://atom.example/feed',
    });
    expect(feed).toMatchObject({
      link: 'https://atom.example/',
      hub: 'https://pubsubhubbub.appspot.com/',
      self: 'https://atom.example/feed',
    });
  });
});

describe('parseFeed Atom content', () => {
  const feed = () =>
    parseFeed(fixture('no-hub-atom.xml'), {
      contentType: 'application/atom+xml',
      baseUrl: 'https://atom.example/feed.atom',
    });

  it('reads the feed fields', () => {
    expect(feed()).toMatchObject({
      title: 'Header &amp; hubs',
      link: 'https://atom.example/',
      description: 'Hub only in the HTTP Link header',
      pubDate: '2026-11-10T08:00:00.000Z',
    });
  });

  it('keeps xhtml content as markup, resolved against the entry link, with its enclosure', () => {
    expect(feed().items[0]).toEqual({
      guid: 'tag:atom.example,2026:1',
      title: 'XHTML content',
      link: 'https://atom.example/posts/1',
      description:
        '<div><p>An <em>xhtml</em> body with <a href="https://atom.example/about">a relative link</a> &amp; an ampersand.</p></div>',
      pubDate: '2026-11-09T09:00:00.123Z',
      enclosure: {
        url: 'https://atom.example/img/1.png',
        type: 'image/png',
        length: 2048,
      },
    });
  });

  it('escapes a text summary and falls back to updated for the date', () => {
    expect(feed().items[1]).toMatchObject({
      description: 'Plain &lt;text&gt; summary<br />second line',
      pubDate: '2026-11-08T09:15:00.000Z',
    });
    expect(feed().items[1]?.title).toBeUndefined();
  });
});

describe('parseFeed JSON Feed', () => {
  const json = {
    version: 'https://jsonfeed.org/version/1.1',
    title: 'Micro',
    home_page_url: 'https://micro.example/',
    feed_url: 'https://micro.example/feed.json',
    hubs: [
      { type: 'rssCloud', url: 'https://cloud.example/' },
      { type: 'WebSub', url: 'https://websub.example/' },
    ],
    items: [
      {
        id: 1,
        url: '/posts/1',
        content_text: 'Line one & <two>\nLine three',
        date_published: '2026-11-10T10:00:00-05:00',
        attachments: [
          {
            url: 'https://micro.example/a.jpg',
            mime_type: 'image/jpeg',
            size_in_bytes: 99,
          },
        ],
      },
      {
        id: 'summary-only',
        summary: 'Just a summary',
        date_modified: '2026-11-09T10:00:00Z',
      },
    ],
  };

  it('reads hubs, items, text content and attachments', () => {
    const feed = parseFeed(JSON.stringify(json), {
      contentType: 'application/json',
      baseUrl: 'https://micro.example/feed.json',
    });
    expect(feed).toMatchObject({
      title: 'Micro',
      hub: 'https://websub.example/',
      self: 'https://micro.example/feed.json',
    });
    expect(feed.items).toEqual([
      {
        guid: '1',
        link: 'https://micro.example/posts/1',
        description: 'Line one &amp; &lt;two&gt;<br />Line three',
        pubDate: '2026-11-10T15:00:00.000Z',
        enclosure: { url: 'https://micro.example/a.jpg', type: 'image/jpeg', length: 99 },
      },
      {
        guid: 'summary-only',
        description: 'Just a summary',
        pubDate: '2026-11-09T10:00:00.000Z',
      },
    ]);
  });

  it('detects JSON by its leading brace when the content type is generic', () => {
    const feed = parseFeed(`\uFEFF  ${JSON.stringify(json)}`, {
      contentType: 'text/plain',
      baseUrl: 'https://micro.example/feed.json',
    });
    expect(feed.title).toBe('Micro');
  });
});

describe('parseFeed rejects non-feeds', () => {
  it.each([
    [
      'an HTML page',
      '<!DOCTYPE html><html><head><title>Hi</title></head><body/></html>',
      'text/html',
    ],
    ['an OPML file', '<opml version="2.0"><head/><body/></opml>', 'text/xml'],
    ['plain text', 'Service unavailable', 'text/plain'],
    ['JSON that is not a JSON Feed', '{"error":"nope"}', 'application/json'],
    ['broken JSON', '{"version":', 'application/feed+json'],
    ['RSS without a channel', '<rss version="2.0"></rss>', 'application/rss+xml'],
  ])('throws on %s', (_label, body, contentType) => {
    expect(() => parseFeed(body, { contentType, baseUrl: 'https://x.example/' })).toThrow();
  });

  it('refuses an entity-expansion bomb instead of expanding it', () => {
    expect(() => parseFeed(fixture('entity-bomb.xml'), rssSource)).toThrow(/limit/i);
  });

  describe('DTD entities past limits tighter than the XML parser’s own', () => {
    const withDtd = (declarations: string[], description: string) =>
      `<?xml version="1.0"?><!DOCTYPE rss [${declarations.join('')}]>` +
      rssWithItem(`<item><guid>1</guid><description>${description}</description></item>`);
    const declare = (name: string, value: string) => `<!ENTITY ${name} "${value}">`;
    const description = (xml: string) => parseFeed(xml, rssSource).items[0]?.description;

    it('refuses more than a thousand expansions, though each is small', () => {
      const ok = withDtd([declare('e', 'abc')], '&e;'.repeat(1_000));
      expect(description(ok)).toBe('abc'.repeat(1_000));
      const many = withDtd([declare('e', 'abc')], '&e;'.repeat(1_001));
      expect(() => description(many)).toThrow(/expansion/i);
    });

    it('refuses more than a hundred declarations', () => {
      const names = (count: number) =>
        Array.from({ length: count }, (_, n) => declare(`e${n}`, 'x'));
      expect(description(withDtd(names(100), '&e99;'))).toBe('x');
      expect(() => description(withDtd(names(101), '&e0;'))).toThrow(/entity count/i);
    });
  });
});

describe('titles reach the clients as HTML-safe text', () => {
  it('escapes markup that entity decoding exposes, since riverviewer.js concatenates titles into HTML', () => {
    const rss = `<rss version="2.0"><channel><title>A &amp;lt;b&amp;gt; feed</title>
      <item><guid>1</guid><title>&lt;script&gt;alert(1)&lt;/script&gt; Tom &amp; Jerry</title></item>
      </channel></rss>`;
    const feed = parseFeed(rss, {
      contentType: 'application/rss+xml',
      baseUrl: 'https://a.example/',
    });
    expect(feed.title).toBe('A &lt;b&gt; feed');
    expect(feed.items[0]?.title).toBe('Tom &amp; Jerry');
  });
});
