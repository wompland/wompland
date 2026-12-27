import { describe, expect, it } from 'vitest';

import { parseFeed } from '../../src/parse/feed.ts';
import { parseOpml } from '../../src/parse/opml.ts';

const BASE = 'https://a.example/';
const WRITTEN = `${BASE}?p=1&#038;q=2`;
const DECODED = `${BASE}?p=1&q=2`;

const parse = (xml: string) => parseFeed(xml, { contentType: 'text/xml', baseUrl: BASE });
const rss = (channel: string) => parse(`<rss version="2.0"><channel>${channel}</channel></rss>`);
const item = (xml: string) => rss(`<item>${xml}</item>`).items[0];

describe('numeric references in a feed', () => {
  it('are decoded in the links of an RSS channel and item', () => {
    const feed = rss(
      `<link>${WRITTEN}</link><atom:link rel="hub" href="${WRITTEN}"/><atom:link rel="self" href="${WRITTEN}"/>` +
        `<item><link>${WRITTEN}</link><enclosure url="${WRITTEN}"/></item>`,
    );
    expect(feed).toMatchObject({ link: DECODED, hub: DECODED, self: DECODED });
    expect(feed.items[0]).toMatchObject({ link: DECODED, enclosure: { url: DECODED } });
  });

  it('are decoded in the dates of a channel and an item', () => {
    const date = '<pubDate>Sun, 01 Nov 2026 00:00:13 &#43;0100</pubDate>';
    const pubDate = '2026-10-31T23:00:13.000Z';
    const feed = rss(`${date}<item><guid>1</guid>${date}</item>`);
    expect(feed).toMatchObject({ pubDate, items: [{ pubDate }] });
  });

  it('are decoded in the links of an Atom entry', () => {
    const entry = `<entry><id>1</id><link href="${BASE}?p=1&#x26;q=2"/></entry>`;
    expect(parse(`<feed>${entry}</feed>`).items[0]?.link).toBe(DECODED);
  });

  it('stay as written in a guid, which names posts already stored', () => {
    expect(item(`<guid>${WRITTEN}</guid>`)).toMatchObject({ guid: WRITTEN, link: DECODED });
    expect(item(`<link>${WRITTEN}</link>`)).toMatchObject({ guid: WRITTEN, link: DECODED });
  });

  it.each([
    ['a named reference', `${BASE}?p=1&amp;q=2`, DECODED],
    ['an escaped reference', `${BASE}?p=1&amp;#38;q=2`, `${BASE}?p=1&#38;q=2`],
    ['CDATA', `<![CDATA[${WRITTEN}]]>`, WRITTEN],
  ])('leave a link with %s decoded once', (_, written, link) => {
    expect(item(`<guid>&#49;</guid><link>${written}</link>`)?.link).toBe(link);
  });

  it.each(['description', 'content:encoded'])('are decoded in the attributes of a %s', (name) => {
    const markup = `&lt;img src=&#34;${BASE}a.jpg&#34; width=&#34;450&#34; alt=&#34;&#34;&gt;`;
    const image = `<img src="${BASE}a.jpg" width="450" alt="" />`;
    const xml = `<item><guid>1</guid><link>${BASE}post</link><${name}>${markup}</${name}></item>`;
    expect(rss(xml).items[0]?.description).toBe(image);
    expect(
      parse(`<rdf:RDF><channel><title>A</title></channel>${xml}</rdf:RDF>`).items[0]?.description,
    ).toBe(image);
  });

  it.each([
    ['an old apostrophe', 'It&#146;s &#34;here&#34;', 'It’s "here"'],
    ['no semicolon', 'caf&#233 au lait &#39;x&#39;', "café au lait 'x'"],
    ['an escaped tag', '&#38;lt;b&#38;gt; &#34;', '&lt;b&gt; "'],
    ['CDATA', '<![CDATA[&#60;b&#62; &#34;]]>&#34;', '&lt;b&gt; ""'],
  ])('are read once, as HTML reads them, in a body with %s', (_, written, description) => {
    expect(item(`<guid>1</guid><description>${written}</description>`)).toMatchObject({
      description,
    });
  });

  it('are not decoded twice in titles and bodies', () => {
    const text = '&amp;amp;#39; &#8217;';
    expect(item(`<guid>1</guid><title>${text}</title><description>${text}</description>`)).toEqual(
      expect.objectContaining({ title: '&amp;#39; ’', description: '&amp;#39; ’' }),
    );
  });
});

describe('numeric references in an OPML list', () => {
  it('are decoded once in its head, and in the URLs it names', () => {
    const { head, entries } = parseOpml(
      `<opml><head><title>T&#039;s &amp;#39;</title></head><body>` +
        `<outline text="T&#039;s" xmlUrl="${WRITTEN}" htmlUrl="${WRITTEN}"/>` +
        `<outline type="include" url="${WRITTEN}"/></body></opml>`,
    );
    expect(head.title).toBe("T's &#39;");
    expect(entries).toEqual([
      { kind: 'feed', outline: { xmlUrl: DECODED, title: "T's", htmlUrl: DECODED } },
      { kind: 'include', url: DECODED },
    ]);
  });
});
