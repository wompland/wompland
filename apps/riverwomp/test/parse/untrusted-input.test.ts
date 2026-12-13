import { describe, expect, it } from 'vitest';

import { parseFeed } from '../../src/parse/feed.ts';
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_HTML_LENGTH,
  MAX_ITEMS_PER_FEED,
  MAX_STORED_HTML_LENGTH,
  MAX_TITLE_LENGTH,
} from '../../src/parse/limits.ts';
import { MAX_NESTING_DEPTH } from '../../src/parse/sanitize.ts';
import { parseOpml } from '../../src/parse/opml.ts';

const BREAKOUT = '"><script src="https://s3.amazonaws.com/evil/x.js"></script>';
const ENCODED_BREAKOUT =
  '%22%3E%3Cscript%20src=%22https://s3.amazonaws.com/evil/x.js%22%3E%3C/script%3E';
const rssSource = { contentType: 'application/rss+xml', baseUrl: 'https://x.example/' };
const atomSource = { contentType: 'application/atom+xml', baseUrl: 'https://x.example/' };

const xmlEscape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

function rss(channelXml: string): string {
  return `<rss version="2.0"><channel><title>t</title>${channelXml}</channel></rss>`;
}

function atomTitles(feedTitle: string, entryTitle: string) {
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom">${feedTitle}<entry><id>1</id>${entryTitle}</entry></feed>`;
  const feed = parseFeed(atom, atomSource);
  return { feed: feed.title, entry: feed.items[0]?.title };
}

function opmlOutlines(outlinesXml: string) {
  const opml = parseOpml(`<opml version="2.0"><head/><body>${outlinesXml}</body></opml>`);
  return opml.entries.flatMap((entry) => (entry.kind === 'feed' ? [entry.outline] : []));
}

describe('URLs served to clients cannot break out of an HTML attribute', () => {
  it('percent-encodes quotes and angle brackets in an item link', () => {
    const feed = parseFeed(
      rss(`<item><guid>1</guid><link>${xmlEscape(`https://x.example/a${BREAKOUT}`)}</link></item>`),
      rssSource,
    );
    expect(feed.items[0]?.link).toBe(`https://x.example/a${ENCODED_BREAKOUT}`);
  });

  it('percent-encodes quotes and angle brackets in an enclosure URL', () => {
    const url = xmlEscape(`https://x.example/a.jpg${BREAKOUT}`);
    const feed = parseFeed(
      rss(`<item><guid>1</guid><enclosure url="${url}" type="image/jpeg"/></item>`),
      rssSource,
    );
    expect(feed.items[0]?.enclosure?.url).toBe(`https://x.example/a.jpg${ENCODED_BREAKOUT}`);
  });

  it('percent-encodes spaces and quotes in the feed link', () => {
    const feed = parseFeed(rss(`<link>${xmlEscape('https://x.example/a b"c')}</link>`), rssSource);
    expect(feed.link).toBe('https://x.example/a%20b%22c');
  });

  it('percent-encodes a JSON Feed item URL', () => {
    const json = {
      version: 'https://jsonfeed.org/version/1.1',
      items: [{ id: '1', url: `https://x.example/a${BREAKOUT}` }],
    };
    const feed = parseFeed(JSON.stringify(json), {
      ...rssSource,
      contentType: 'application/json',
    });
    expect(feed.items[0]?.link).toBe(`https://x.example/a${ENCODED_BREAKOUT}`);
  });

  it('keeps WebSub hub and self exactly as written, since the hub matches the topic byte for byte', () => {
    const atom =
      '<feed xmlns="http://www.w3.org/2005/Atom"><link rel="hub" href="HTTPS://Hub.Example"/>' +
      '<link rel="self" href="HTTPS://X.Example/Feed?a=1"/></feed>';
    const feed = parseFeed(atom, atomSource);
    expect(feed.hub).toBe('HTTPS://Hub.Example');
    expect(feed.self).toBe('HTTPS://X.Example/Feed?a=1');
  });
});

const HOSTILE_HOSTS: [string, string][] = [
  ['a quote', 'https://EVIL"ONERROR="Alert(1)"/'],
  ['an apostrophe', "https://evil'onerror='alert(1)'/"],
  ['an equals sign', 'https://evil=x.example/'],
  ['a parenthesis', 'https://evil(1).example/'],
  ['a brace', 'https://evil{x}.example/'],
  ['an ampersand', 'https://evil&x.example/'],
  ['a semicolon', 'https://evil;x.example/'],
  ['an encoded colon', 'https://evil.example"style="position&colon;fixed"x/'],
  ['a backtick', 'https://evil`x.example/'],
];

/** Every URL field the clients paste into an attribute, all set to `url`. */
function servedUrls(url: string) {
  const escaped = xmlEscape(url);
  const feed = parseFeed(
    rss(
      `<link>${escaped}</link><item><guid isPermaLink="false">1</guid>` +
        `<link>${escaped}</link><enclosure url="${escaped}" type="image/png"/></item>`,
    ),
    rssSource,
  );
  const [outline] = opmlOutlines(
    `<outline text="a" xmlUrl="https://a.example/feed" htmlUrl="${escaped}"/>`,
  );
  const item = feed.items[0];
  return {
    feedLink: feed.link,
    itemLink: item?.link,
    enclosureUrl: item?.enclosure?.url,
    htmlUrl: outline?.htmlUrl,
  };
}

describe('URLs served to clients have a plain host', () => {
  it('has hostile hosts the URL parser accepts, or the cases below prove nothing', () => {
    for (const [, url] of HOSTILE_HOSTS) expect(URL.canParse(url)).toBe(true);
    expect(new URL('https://EVIL"ONERROR="Alert(1)"/').href).toContain('"');
  });

  it.each(HOSTILE_HOSTS)('refuses a host with %s in every served field', (_label, url) => {
    expect(servedUrls(url)).toEqual({
      feedLink: undefined,
      itemLink: undefined,
      enclosureUrl: undefined,
      htmlUrl: undefined,
    });
  });

  it.each([
    ['a DNS name', 'https://Blog.Example/a', 'https://blog.example/a'],
    ['an underscore label', 'https://my_blog.example/a', 'https://my_blog.example/a'],
    ['an IDN, as punycode', 'https://bücher.example/', 'https://xn--bcher-kva.example/'],
    ['an IPv4 address and port', 'http://192.0.2.1:8080/x', 'http://192.0.2.1:8080/x'],
    ['a bracketed IPv6 address', 'http://[2001:db8::1]/x', 'http://[2001:db8::1]/x'],
  ])('keeps a link whose host is %s', (_label, url, href) => {
    const served = servedUrls(url);
    expect(served).toEqual({
      feedLink: href,
      itemLink: href,
      enclosureUrl: href,
      htmlUrl: href,
    });
  });

  it('percent-encodes the apostrophe and backtick that URL serialization leaves alone', () => {
    expect(servedUrls("https://u'x@x.example/it's?q=a`b#it's").itemLink).toBe(
      'https://u%27x@x.example/it%27s?q=a%60b#it%27s',
    );
  });
});

describe('OPML outlines are safe to serve', () => {
  it('drops an htmlUrl that is not http(s) and encodes one that is', () => {
    const outlines = opmlOutlines(
      '<outline text="a" xmlUrl="https://a.example/feed" htmlUrl="javascript:alert(1)"/>' +
        '<outline text="b" xmlUrl="https://b.example/feed" htmlUrl="https://b.example/&quot;&gt;x"/>',
    );
    expect(outlines[0]).toEqual({ xmlUrl: 'https://a.example/feed', title: 'a' });
    expect(outlines[1]?.htmlUrl).toBe('https://b.example/%22%3Ex');
  });

  it.each([
    ['a quote', 'https://x.example/a&quot;b'],
    ['an angle bracket', 'https://x.example/a&lt;b'],
    ['an apostrophe', "https://x.example/a'b"],
    ['a backtick', 'https://x.example/a`b'],
    ['a space', 'https://x.example/a b'],
    ['a javascript: scheme', 'javascript:alert(1)'],
    ['a relative path', '/feed.xml'],
  ])('drops an outline whose xmlUrl has %s', (_label, xmlUrl) => {
    const outlines = opmlOutlines(
      `<outline text="bad" xmlUrl="${xmlUrl}"/><outline text="good" xmlUrl="https://ok.example/feed"/>`,
    );
    expect(outlines).toEqual([{ xmlUrl: 'https://ok.example/feed', title: 'good' }]);
  });

  it('HTML-escapes the xmlUrl when it stands in for a title that strips to nothing', () => {
    const outlines = opmlOutlines(
      '<outline text="&lt;b&gt;&lt;/b&gt;" xmlUrl="https://x.example/feed?a=1&amp;b=2"/>',
    );
    expect(outlines[0]).toEqual({
      xmlUrl: 'https://x.example/feed?a=1&b=2',
      title: 'https://x.example/feed?a=1&amp;b=2',
    });
  });
});

describe('item HTML is capped before sanitizing', () => {
  const description = (html: string): string => {
    const xml = rss(`<item><guid>1</guid><description>${xmlEscape(html)}</description></item>`);
    return parseFeed(xml, rssSource).items[0]?.description ?? '';
  };

  // A thousand levels, so a limit raised past them fails here in milliseconds.
  it('cuts a deeply nested description at the nesting limit', () => {
    const clean = description(`${'<b>'.repeat(1_000)}x`);
    expect(clean.match(/<b>/g)?.length).toBe(MAX_NESTING_DEPTH);
  });

  it.each([
    { built: 'self-closing tags, which HTML reads as open tags', unit: '<div/>x' },
    { built: 'a disallowed element, dropped from the output', unit: '<font>x' },
    { built: 'raw-text fallback markup', opener: '<iframe>', unit: '<div>x' },
  ])('cuts nesting built from $built at the limit', ({ opener = '', unit }) => {
    const clean = description(opener + unit.repeat(1_000));
    const openerDepth = opener === '' ? 0 : 1;
    expect(clean.match(/x/g)?.length).toBe(MAX_NESTING_DEPTH - openerDepth);
  });

  it('keeps everything before the tag that nests too deep', () => {
    // Capped, so a limit raised past it fails here in milliseconds, not minutes.
    const depth = Math.min(MAX_NESTING_DEPTH, 1_000);
    const shallow = `<em>kept</em>${'<div>'.repeat(depth)}`;
    const clean = description(`${shallow}<div>dropped`);
    expect(clean).toBe(`${shallow}${'</div>'.repeat(depth)}`);
  });

  it('keeps a long post with thousands of shallow tags whole, like highlighted code', () => {
    const line = '<span title="k">const</span> <span>x</span> = <b>1</b>;<br>';
    const post = `<pre><code>${line.repeat(2_000)}</code></pre>`;
    expect(post.length).toBeGreaterThan(100_000);
    expect(description(post)).toBe(post.replaceAll('<br>', '<br />'));
  });

  it('keeps paragraphs whose end tags are left out', () => {
    const post = '<p>one'.repeat(1_000);
    expect(description(post)).toBe('<p>one</p>'.repeat(1_000));
  });

  it('keeps a long item, as its text cut short, instead of dropping it', () => {
    const clean = description(`<p>${'a'.repeat(MAX_HTML_LENGTH * 2)}</p>`);
    expect(clean).toBe('a'.repeat(MAX_STORED_HTML_LENGTH));
  });

  it('bounds a title the same way', () => {
    const xml = `<rss><channel><title>${xmlEscape('<b>'.repeat(1_000))}x</title></channel></rss>`;
    expect(parseFeed(xml, rssSource).title).toBeUndefined();
  });
});

describe('items within one fetch', () => {
  const day = (n: number): string => new Date(Date.UTC(2026, 0, 1 + n)).toUTCString();
  const guids = (xml: string): string[] =>
    parseFeed(rss(xml), rssSource).items.map((item) => item.guid);
  const range = (from: number, to: number): string[] =>
    Array.from({ length: to - from }, (_, i) => String(from + i));

  it(`keeps the ${MAX_ITEMS_PER_FEED} newest items of a feed listed oldest first`, () => {
    const items = range(0, 300).map(
      (n) => `<item><guid>${n}</guid><pubDate>${day(Number(n))}</pubDate></item>`,
    );
    expect(guids(items.join(''))).toEqual(range(300 - MAX_ITEMS_PER_FEED, 300));
  });

  it('keeps a newest-first feed in document order', () => {
    const items = range(0, 300).map(
      (n) => `<item><guid>${n}</guid><pubDate>${day(300 - Number(n))}</pubDate></item>`,
    );
    expect(guids(items.join(''))).toEqual(range(0, MAX_ITEMS_PER_FEED));
  });

  it('prefers dated items, then undated items in document order', () => {
    const undated = range(0, 150).map((n) => `<item><guid>u${n}</guid></item>`);
    const dated = range(0, 150).map(
      (n) => `<item><guid>d${n}</guid><pubDate>${day(Number(n))}</pubDate></item>`,
    );
    const kept = guids(undated.join('') + dated.join(''));
    expect(kept).toEqual([
      ...range(0, MAX_ITEMS_PER_FEED - 150).map((n) => `u${n}`),
      ...range(0, 150).map((n) => `d${n}`),
    ]);
  });

  it('keeps the first of two items that share a guid', () => {
    const feed = parseFeed(
      rss(
        '<item><guid>same</guid><title>first</title></item>' +
          '<item><guid>other</guid></item><item><guid>same</guid><title>second</title></item>',
      ),
      rssSource,
    );
    expect(feed.items.map((item) => [item.guid, item.title])).toEqual([
      ['same', 'first'],
      ['other', undefined],
    ]);
  });

  it('keeps the first of two guid-less items whose links resolve to one URL', () => {
    const xml =
      '<item><link>https://X.example/a</link><title>first</title></item>' +
      '<item><link>https://x.example/a</link><title>second</title></item>';
    expect(parseFeed(rss(xml), rssSource).items.map((item) => item.title)).toEqual(['first']);
  });

  it('drops repeated guids before counting towards the cap', () => {
    const repeats = '<item><guid>same</guid></item>'.repeat(MAX_ITEMS_PER_FEED);
    const rest = range(0, 50).map((n) => `<item><guid>${n}</guid></item>`);
    expect(guids(repeats + rest.join(''))).toEqual(['same', ...range(0, 50)]);
  });
});

describe('enclosure types', () => {
  const enclosure = (type: string) =>
    parseFeed(
      rss(
        `<item><guid>1</guid><enclosure url="https://x.example/a.png" type="${xmlEscape(type)}" length="5"/></item>`,
      ),
      rssSource,
    ).items[0]?.enclosure;

  it.each(['image/png', 'application/atom+xml', 'audio/x-m4a', 'image/*'])(
    'keeps the MIME type %s',
    (type) => {
      expect(enclosure(type)).toEqual({
        url: 'https://x.example/a.png',
        type,
        length: 5,
      });
    },
  );

  it.each(['image/png" onerror="alert(1)', '<script>', 'image', 'image/png; x="y"'])(
    'drops the type %s and keeps the enclosure',
    (type) => {
      expect(enclosure(type)).toEqual({ url: 'https://x.example/a.png', length: 5 });
    },
  );
});

describe('titles keep their text and stay HTML-safe', () => {
  const jsonSource = { ...rssSource, contentType: 'application/json' };
  const rssTitle = (title: string) =>
    parseFeed(rss(`<item><guid>1</guid><title>${title}</title></item>`), rssSource).items[0]?.title;

  it.each([
    [
      'decodes an entity the feed encoded twice',
      'RE: &amp;ldquo;This&amp;rdquo; &amp;#8217;',
      'RE: “This” ’',
    ],
    ['strips encoded markup', 'Sort &lt;i&gt;of&lt;/i&gt; done', 'Sort of done'],
    [
      'escapes what is left',
      'Tom &amp;amp; "Jerry" &amp;lt;3',
      'Tom &amp; &quot;Jerry&quot; &lt;3',
    ],
  ])('RSS 2.0 title: %s', (_label, title, expected) => {
    expect(rssTitle(title)).toBe(expected);
  });

  it('reads RSS 1.0 titles the same way', () => {
    const rdf =
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/">' +
      '<channel><title>A &lt;b&gt;bold&lt;/b&gt; feed</title></channel>' +
      '<item rdf:about="https://x.example/1"><title>Caf&amp;eacute; &amp;amp; bar</title></item></rdf:RDF>';
    const feed = parseFeed(rdf, rssSource);
    expect(feed.title).toBe('A bold feed');
    expect(feed.items[0]?.title).toBe('Café &amp; bar');
  });

  it('reads JSON Feed titles the same way', () => {
    const json = {
      version: 'https://jsonfeed.org/version/1.1',
      title: '"Quotes" &amp; <b>tags</b>',
      items: [{ id: '1', title: 'Caf&eacute; <i>au</i> lait' }],
    };
    const feed = parseFeed(JSON.stringify(json), jsonSource);
    expect(feed.title).toBe('&quot;Quotes&quot; &amp; tags');
    expect(feed.items[0]?.title).toBe('Café au lait');
  });

  it('strips markup from Atom html and xhtml titles', () => {
    expect(
      atomTitles(
        '<title type="html">&lt;b&gt;Bold&lt;/b&gt; &amp;amp; more</title>',
        '<title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">X <b>y</b> &amp; z</div></title>',
      ),
    ).toEqual({ feed: 'Bold &amp; more', entry: 'X y &amp; z' });
  });

  it('keeps the text of an Atom text title', () => {
    expect(
      atomTitles(
        '<title>A &lt;b&gt; feed</title>',
        '<title type="text">Using the &lt;dialog&gt; element</title>',
      ),
    ).toEqual({ feed: 'A &lt;b&gt; feed', entry: 'Using the &lt;dialog&gt; element' });
  });

  it('keeps a line break in an Atom text title as a space', () => {
    expect(
      atomTitles('<title>t</title>', "<title>Let's get climbing\n#photography</title>").entry,
    ).toBe("Let's get climbing #photography");
  });

  it.each([
    ['RSS 2.0', rss('<item><guid>1</guid><title>TITLE</title></item>'), rssSource],
    [
      'Atom text',
      '<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>1</id><title>TITLE</title></entry></feed>',
      atomSource,
    ],
    [
      'Atom html',
      '<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>1</id><title type="html">TITLE</title></entry></feed>',
      atomSource,
    ],
  ])('never serves markup in a %s title', (_label, xml, source) => {
    const hostile = xmlEscape('x <img src=y onerror=alert(1)> "q" <script>alert(2)</script>');
    for (const title of [hostile, xmlEscape(hostile)]) {
      const served = parseFeed(xml.replace('TITLE', title), source).items[0]?.title ?? '';
      expect(served).not.toMatch(/[<>"]/);
      expect(served).toContain('x');
    }
  });
});

describe('feed-level text is short, since every broadcast and feed list carries it', () => {
  const channel = (title: string, description: string) =>
    parseFeed(
      `<rss><channel><title>${title}</title><description>${description}</description>` +
        `<item><guid>1</guid><title>${title}</title></item></channel></rss>`,
      rssSource,
    );

  it('cuts a long title and description, ending each with an ellipsis', () => {
    const feed = channel('t'.repeat(5_000), 'd'.repeat(5_000_000));
    expect(feed.title).toBe(`${'t'.repeat(MAX_TITLE_LENGTH)}…`);
    expect(feed.description).toBe(`${'d'.repeat(MAX_DESCRIPTION_LENGTH)}…`);
    expect(feed.items[0]?.title).toBe(`${'t'.repeat(MAX_TITLE_LENGTH)}…`);
  });

  it('leaves text at the limit alone', () => {
    const feed = channel('t'.repeat(MAX_TITLE_LENGTH), 'd'.repeat(MAX_DESCRIPTION_LENGTH));
    expect(feed.title).toBe('t'.repeat(MAX_TITLE_LENGTH));
    expect(feed.description).toBe('d'.repeat(MAX_DESCRIPTION_LENGTH));
  });

  it('cuts the text, not its escaped form, and never splits a character', () => {
    const feed = channel(`${'&amp;amp;'.repeat(MAX_TITLE_LENGTH - 1)}😀😀`, 'd');
    expect(feed.title).toBe(`${'&amp;'.repeat(MAX_TITLE_LENGTH - 1)}…`);
  });
});

describe('Atom text titles', () => {
  const atom = (title: string) => `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>F</title>
<entry><id>1</id><title type="text">${title}</title></entry></feed>`;
  const titleOf = (title: string) =>
    parseFeed(atom(title), {
      contentType: 'application/atom+xml',
      baseUrl: 'https://a.example/',
    }).items[0]?.title;

  it('decodes entity references a feed encoded twice', () => {
    expect(titleOf('&amp;ldquo;Breadcrumbs&amp;rdquo; &amp;#8211; done')).toBe(
      '“Breadcrumbs” – done',
    );
  });

  it('keeps tags in a text title as text, escaped', () => {
    expect(titleOf('Using &lt;hr&gt; well')).toBe('Using &lt;hr&gt; well');
  });

  it('never serves markup decoded from a double-encoded tag', () => {
    expect(titleOf('&amp;lt;script&amp;gt;x&amp;lt;/script&amp;gt;')).not.toMatch(/[<"]/);
  });
});
