import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { parseFeed } from '../../src/parse/feed.ts';
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_GUID_LENGTH,
  MAX_HEAD_VALUE_LENGTH,
  MAX_HTML_LENGTH,
  MAX_MIME_TYPE_LENGTH,
  MAX_SOURCE_FIELD_LENGTH,
  MAX_STORED_HTML_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_URL_LENGTH,
} from '../../src/parse/limits.ts';
import { parseOpml } from '../../src/parse/opml.ts';
import { storedMarkup } from '../../src/parse/html.ts';
import { MAX_NESTING_DEPTH } from '../../src/parse/sanitize.ts';
import type { ParsedFeed } from '../../src/types.ts';

const BASE = 'https://x.example/';
const rssSource = { contentType: 'application/rss+xml', baseUrl: BASE };
const jsonSource = { contentType: 'application/feed+json', baseUrl: BASE };
/** The most a field can feasibly be: a whole default-sized feed. */
const HUGE = 3_900_000;
const sha256 = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`;
/** An https URL of exactly `length` characters. */
const urlOf = (length: number) => `${BASE}${'a'.repeat(length - BASE.length)}`;

const rss = (channel: string, item = '') =>
  parseFeed(
    `<rss version="2.0" xmlns:source="http://source.scripting.com/"><channel><title>t</title>${channel}<item>${item}</item></channel></rss>`,
    rssSource,
  );
const item = (xml: string) => rss('', xml).items[0]!;

describe('a guid', () => {
  it(`is kept as it is up to ${MAX_GUID_LENGTH} characters`, () => {
    const guid = 'g'.repeat(MAX_GUID_LENGTH);
    expect(item(`<guid>${guid}</guid>`).guid).toBe(guid);
  });

  it('past that is a hash of the whole of it, the same on every parse', () => {
    const guid = 'g'.repeat(MAX_GUID_LENGTH + 1);
    const once = item(`<guid>${guid}</guid>`).guid;
    expect(once).toBe(sha256(guid));
    expect(item(`<guid>${guid}</guid>`).guid).toBe(once);
    expect(item(`<guid>${guid.slice(1)}h</guid>`).guid).not.toBe(once);
  });

  it('of feed size dedupes like any other', () => {
    const guid = 'g'.repeat(HUGE);
    const feed = rss('', `<guid>${guid}</guid></item><item><guid>${guid}</guid>`);
    expect(feed.items.map((i) => i.guid)).toEqual([sha256(guid)]);
  });

  it('taken from a long link is hashed, and the link is kept', () => {
    const link = urlOf(MAX_GUID_LENGTH + 10);
    expect(item(`<link>${link}</link>`)).toMatchObject({ guid: sha256(link), link });
  });
});

describe('a URL', () => {
  const fits = urlOf(MAX_URL_LENGTH);
  const over = urlOf(MAX_URL_LENGTH + 1);

  it(`is kept up to ${MAX_URL_LENGTH} characters and left out past that`, () => {
    expect(item(`<guid>1</guid><link>${fits}</link>`).link).toBe(fits);
    expect(item(`<guid>1</guid><link>${over}</link>`)).not.toHaveProperty('link');
  });

  it('is measured once resolved and encoded', () => {
    const relative = `${'"'.repeat(MAX_URL_LENGTH / 3)}`;
    expect(item(`<guid>1</guid><link>${relative}</link>`)).not.toHaveProperty('link');
  });

  it('of an enclosure, past the limit, takes the enclosure with it', () => {
    const enclosure = (url: string) =>
      item(`<guid>1</guid><enclosure url="${url}" type="audio/mpeg" length="5"/>`).enclosure;
    expect(enclosure(fits)).toEqual({ url: fits, type: 'audio/mpeg', length: 5 });
    expect(enclosure(urlOf(HUGE))).toBeUndefined();
  });

  it('of the feed, its hub, its self and its cloud, past the limit, is left out', () => {
    const feed = rss(
      `<link>${over}</link><atom:link xmlns:atom="http://www.w3.org/2005/Atom" rel="hub" href="${over}"/>` +
        `<atom:link xmlns:atom="http://www.w3.org/2005/Atom" rel="self" href="${over}"/>` +
        `<cloud domain="x.example" port="80" path="/${'p'.repeat(MAX_URL_LENGTH)}" protocol="http-post"/>`,
    );
    expect(Object.keys(feed).sort()).toEqual(['items', 'title']);
  });

  it('of a WebSub hub is kept as written when it fits', () => {
    const hub = `${fits.slice(0, -2)}/.`;
    const feed = rss(
      `<atom:link xmlns:atom="http://www.w3.org/2005/Atom" rel="hub" href="${hub}"/>`,
    );
    expect(feed.hub).toBe(hub);
  });

  it('of a WebSub hub written past the limit is kept as resolved, if that fits', () => {
    const hub = `${BASE}${'./'.repeat(MAX_URL_LENGTH)}x`;
    const feed = rss(
      `<atom:link xmlns:atom="http://www.w3.org/2005/Atom" rel="hub" href="${hub}"/>`,
    );
    expect(feed.hub).toBe(`${BASE}x`);
  });
});

describe('an enclosure type', () => {
  it(`is kept up to ${MAX_MIME_TYPE_LENGTH} characters and left out past that`, () => {
    const type = (subtype: string) =>
      item(`<guid>1</guid><enclosure url="${BASE}a.mp3" type="audio/${subtype}"/>`).enclosure?.type;
    const fits = 'x'.repeat(MAX_MIME_TYPE_LENGTH - 'audio/'.length);
    expect(type(fits)).toBe(`audio/${fits}`);
    expect(type(`${fits}x`)).toBeUndefined();
  });
});

describe('source fields past their limit', () => {
  it('are left out by the parser, so nothing renders them', () => {
    const text = 'a'.repeat(MAX_SOURCE_FIELD_LENGTH / 2);
    const parsed = item(
      `<guid>1</guid><source:markdown>${'m'.repeat(MAX_SOURCE_FIELD_LENGTH + 1)}</source:markdown>` +
        `<source:outline text="${text}"><source:outline text="${text}"/></source:outline>`,
    );
    expect(parsed).not.toHaveProperty('markdowntext');
    expect(parsed).not.toHaveProperty('outline');
  });

  it('are kept up to it', () => {
    const markdowntext = 'm'.repeat(MAX_SOURCE_FIELD_LENGTH);
    const parsed = item(`<guid>1</guid><source:markdown>${markdowntext}</source:markdown>`);
    expect(parsed.markdowntext).toBe(markdowntext);
  });
});

describe('item markup', () => {
  const kept = (html: string) =>
    item(`<guid>1</guid><description><![CDATA[${html}]]></description>`).description ?? '';
  const LIMIT = MAX_STORED_HTML_LENGTH;

  it(`is at most ${MAX_HTML_LENGTH} characters read, then sanitized`, () => {
    expect(kept(`<p>${'a'.repeat(HUGE)}</p>`)).toBe('a'.repeat(LIMIT));
  });

  it(`is kept whole up to ${LIMIT} characters`, () => {
    const whole = `<p>${'a'.repeat(LIMIT - 7)}</p>`;
    expect(kept(whole)).toBe(whole);
  });

  it(`is kept as its escaped text, cut to ${LIMIT} characters, past them`, () => {
    const post = `<p>&lt;b&gt; <b>bold</b></p><p>${'a'.repeat(LIMIT)}</p>`;
    expect(kept(post)).toBe(`&lt;b&gt; bold${'a'.repeat(LIMIT - 14)}`);
  });

  it.each([0, 1, 2, 3, 4])('is cut before an entity the cut would split %i in', (into) => {
    const text = 'a'.repeat(LIMIT - into);
    expect(kept(`${text}${'&'.repeat(HUGE)}`)).toBe(text);
  });

  it('is cut before a character the cut would split', () => {
    const cut = kept(`a${'😀'.repeat(LIMIT)}`);
    expect(cut).toBe(`a${'😀'.repeat(LIMIT / 2 - 1)}`);
  });

  it.each([
    ['empty elements nested in ones that close', '<p><font><hr></font></p>'.repeat(20_000)],
    [
      'elements reopened deep',
      `${'<p><center>'.repeat(60)}${'</center></p>'.repeat(60)}`.repeat(700),
    ],
    ['ampersands', '&'.repeat(HUGE)],
    ['nesting past the limit', `${'<blockquote>'.repeat(MAX_NESTING_DEPTH)}${'a'.repeat(LIMIT)}`],
  ])(`is never longer than ${LIMIT} characters, from %s`, (_, html) => {
    expect(kept(html).length).toBeLessThanOrEqual(LIMIT);
  });

  it(`is never longer than ${LIMIT} characters from random markup, and stored the same again`, () => {
    const markup = '<p>|</p>|<font>|<hr>|<center>|</center>|<blockquote>|<a href="x">|</a>';
    const pieces = [
      ...`${markup}|<|&|&amp;|"|😀|\u0001|<br>|text `.split('|'),
      'word &amp; '.repeat(100),
    ];
    let seed = 57;
    const next = () => (seed = (seed * 48_271) % 2_147_483_647);
    for (let run = 0; run < 8; run += 1) {
      const parts = Array.from({ length: 20_000 }, () => pieces[next() % pieces.length]);
      const cut = kept(parts.join(''));
      expect(cut.length).toBeLessThanOrEqual(LIMIT);
      expect(cut.isWellFormed()).toBe(true);
      expect(cut).not.toMatch(/&[a-z]*$/);
      expect(storedMarkup(cut)).toBe(cut);
    }
  });
});

describe('U+0000', () => {
  const nul = '\u0000';

  it('is taken out of every field of an XML feed', () => {
    const parsed = rss(
      `<description>d${nul}d</description>`,
      `<guid>g${nul}1</guid><title>t${nul}t</title><link>${BASE}a${nul}b</link>` +
        `<description>&lt;p&gt;a${nul}b&lt;/p&gt;</description>` +
        `<source:markdown>m${nul}m</source:markdown>`,
    );
    expect(JSON.stringify(parsed)).not.toContain('\\u0000');
    expect(parsed.items[0]).toMatchObject({
      guid: 'g1',
      title: 'tt',
      link: `${BASE}ab`,
      description: '<p>ab</p>',
      markdowntext: 'mm',
    });
  });

  it('is taken out of every string of a JSON Feed, escaped or not', () => {
    const json = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: `a${nul}b`,
      items: [
        {
          id: `i${nul}d`,
          title: `t${nul}`,
          content_text: `c${nul}c`,
          url: `${BASE}u${nul}`,
        },
      ],
    });
    const parsed = parseFeed(json, jsonSource);
    expect(JSON.stringify(parsed)).not.toContain('\\u0000');
    expect(parsed.items[0]).toMatchObject({ guid: 'id', title: 't', link: `${BASE}u` });
  });

  it('is taken out of a list', () => {
    const opml = parseOpml(
      `<opml><head><title>h${nul}</title></head><body><outline xmlUrl="${BASE}f" text="o${nul}t" description="d${nul}"/></body></opml>`,
    );
    expect(JSON.stringify(opml)).not.toContain('\\u0000');
    expect(opml.head.title).toBe('h');
  });
});

describe('a list', () => {
  const outline = (attributes: string) =>
    parseOpml(`<opml><head/><body><outline ${attributes}/></body></opml>`).entries;
  const feed = (attributes: string) => {
    const [entry] = outline(`xmlUrl="${BASE}f" ${attributes}`);
    return entry?.kind === 'feed' ? entry.outline : undefined;
  };

  it('cuts an outline’s title and description', () => {
    const parsed = feed(`text="${'t'.repeat(HUGE)}" description="${'d'.repeat(HUGE)}"`);
    expect(parsed?.title).toBe(`${'t'.repeat(MAX_TITLE_LENGTH)}…`);
    expect(parsed?.description).toBe(`${'d'.repeat(MAX_DESCRIPTION_LENGTH)}…`);
  });

  it('leaves out an htmlUrl, an xmlUrl or an include past the URL limit', () => {
    const over = urlOf(MAX_URL_LENGTH + 1);
    expect(feed(`htmlUrl="${over}"`)).toEqual({ xmlUrl: `${BASE}f`, title: `${BASE}f` });
    expect(outline(`xmlUrl="${over}"`)).toEqual([]);
    expect(outline(`type="include" url="${over}"`)).toEqual([]);
  });

  it(`leaves out a head value past ${MAX_HEAD_VALUE_LENGTH} characters`, () => {
    const fits = 'v'.repeat(MAX_HEAD_VALUE_LENGTH);
    const opml = parseOpml(
      `<opml><head><title>${fits}</title><docs>${fits}v</docs></head><body/></opml>`,
    );
    expect(opml.head).toEqual({ title: fits });
  });
});

describe('a feed with every field the size of the feed', () => {
  const big = 'x'.repeat(HUGE);
  const bigUrl = urlOf(HUGE);

  /** Every string in `value`, with the path to it. */
  function strings(value: unknown, path = ''): [string, string][] {
    if (typeof value === 'string') return [[path, value]];
    if (typeof value !== 'object' || value === null) return [];
    return Object.entries(value).flatMap(([key, child]) => strings(child, `${path}.${key}`));
  }

  const longest = (feed: ParsedFeed) =>
    Math.max(
      ...strings(feed)
        .filter(([path]) => !path.endsWith('.description'))
        .map(([, text]) => text.length),
    );

  it('keeps every other field within six times the title limit', () => {
    const fromRss = rss(
      `<link>${bigUrl}</link><description>${big}</description>`,
      `<guid>${big}</guid><title>${big}</title><link>${bigUrl}</link>` +
        `<enclosure url="${bigUrl}" type="audio/${big}"/>`,
    );
    const fromJson = parseFeed(
      JSON.stringify({
        version: 'https://jsonfeed.org/version/1.1',
        home_page_url: bigUrl,
        items: [
          {
            id: big,
            title: big,
            url: bigUrl,
            attachments: [{ url: bigUrl, mime_type: big }],
          },
        ],
      }),
      jsonSource,
    );
    for (const feed of [fromRss, fromJson])
      expect(longest(feed)).toBeLessThanOrEqual(6 * MAX_TITLE_LENGTH + 1);
  });
});
