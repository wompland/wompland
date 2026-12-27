import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Url } from '@wompland/domain';

import { discover, DiscoveryError } from '../src/discover/discover.ts';
import { RefusedError, UnreachableError, type LoadDocument } from '../src/discover/document.ts';

type Reply = string | { body: string; status?: number; url?: string };

/** A web of pages by address. Any other address cannot be reached. */
function web(pages: Record<string, Reply>): LoadDocument {
  return (url) => {
    const reply = pages[url];
    if (reply === undefined) return Promise.reject(new UnreachableError('ENOTFOUND'));
    const {
      body,
      status = 200,
      url: at = url,
    } = typeof reply === 'string' ? { body: reply } : reply;
    return Promise.resolve({ url: at as Url, ok: status < 400, status, body });
  };
}

const rss = (title: string, link = '') =>
  `<?xml version="1.0"?><!-- hi --><rss version="2.0"><channel><title>${title}</title>${link && `<link>${link}</link>`}</channel></rss>`;
const atom = (title: string, site: string) =>
  `<feed xmlns="http://www.w3.org/2005/Atom"><link rel="self" href="https://x.example/self"/><title type="html">${title}</title><link href="${site}"/></feed>`;
const page = (...links: string[]) => `<!doctype html><html><head>${links.join('')}</head></html>`;
const link = (href: string, type = 'application/rss+xml') =>
  `<link rel="alternate" type="${type}" href="${href}">`;

/** The feeds behind an address that is not an OPML list. */
async function feedsAt(address: string, load: LoadDocument) {
  const found = await discover(address, load);
  assert.equal(found.kind, 'feeds');
  return found.feeds;
}
const urlsOf = async (address: string, pages: Record<string, Reply>) =>
  (await feedsAt(address, web(pages))).map((feed) => feed.feedUrl);

describe('an address that is already a feed', () => {
  it('reads RSS', async () => {
    const feeds = await feedsAt(
      'https://a.example/rss',
      web({ 'https://a.example/rss': rss('Tom &amp; Ann&#8217;s', 'https://a.example/') }),
    );
    assert.deepEqual(feeds, [
      {
        format: 'RSS',
        title: 'Tom & Ann’s',
        feedUrl: 'https://a.example/rss',
        siteUrl: 'https://a.example/',
      },
    ]);
  });

  it('reads Atom, taking the site from the alternate link', async () => {
    const feeds = await feedsAt(
      'https://a.example/atom',
      web({ 'https://a.example/atom': atom('A', '/home') }),
    );
    assert.deepEqual(feeds, [
      {
        format: 'Atom',
        title: 'A',
        feedUrl: 'https://a.example/atom',
        siteUrl: 'https://a.example/home',
      },
    ]);
  });

  it('decodes an Atom title once, or twice when it is HTML', async () => {
    const titleOf = async (title: string) => {
      const feed = `<feed xmlns="http://www.w3.org/2005/Atom">${title}</feed>`;
      return (await feedsAt('https://a.example/', web({ 'https://a.example/': feed })))[0]?.title;
    };
    assert.equal(await titleOf('<title type="html">A &amp;amp; &lt;b>B&lt;/b></title>'), 'A & B');
    assert.equal(await titleOf('<title>A &amp;amp; B</title>'), 'A &amp; B');
  });

  it('reads JSON Feed', async () => {
    const body = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: 'J',
      home_page_url: 'https://a.example/',
    });
    const [feed] = await feedsAt('https://a.example/j', web({ 'https://a.example/j': body }));
    assert.deepEqual([feed?.format, feed?.title], ['JSON Feed', 'J']);
  });

  it('reads RSS 1.0 and names an untitled feed after its host', async () => {
    const body = '<rdf:RDF><channel></channel></rdf:RDF>';
    const [feed] = await feedsAt('https://a.example/r', web({ 'https://a.example/r': body }));
    assert.equal(feed?.title, 'a.example');
  });

  it('keeps the address given when it redirects', async () => {
    const pages = { 'https://a.example/rss': { body: rss('A'), url: 'https://cdn.example/1' } };
    assert.deepEqual(await urlsOf('https://a.example/rss', pages), ['https://a.example/rss']);
  });
});

describe('an address that is an OPML list', () => {
  const at = 'https://a.example/l.opml';
  const opml = (head: string) => `<?xml version="1.0"?><opml version="2.0">${head}<body/></opml>`;

  it('gives the list with its title, at the address typed', async () => {
    const body = `\uFEFF${opml('<head><title>Tom &amp; Ann</title></head>')}`;
    const pages = { [at]: { body, url: 'https://cdn.example/1' } };
    assert.deepEqual(await discover(' a.example/l.opml ', web(pages)), {
      kind: 'list',
      include: { title: 'Tom & Ann', url: at },
    });
  });

  it('names an untitled list after its host', async () => {
    const found = await discover(at, web({ [at]: opml('') }));
    assert.deepEqual(found, { kind: 'list', include: { title: 'a.example', url: at } });
  });

  for (const [what, reply] of Object.entries({
    'an error page': { body: opml(''), status: 404 },
    'a broken document': '<opml',
    'a page that shows OPML': page('<pre><opml></opml></pre>'),
  })) {
    it(`takes ${what} for no list`, async () => {
      await assert.rejects(discover(at, web({ [at]: reply })), DiscoveryError);
    });
  }
});

describe('an address typed by hand', () => {
  it('needs no scheme, and falls back to http', async () => {
    assert.deepEqual(await urlsOf(' a.example/rss ', { 'https://a.example/rss': rss('A') }), [
      'https://a.example/rss',
    ]);
    assert.deepEqual(await urlsOf('a.example/rss', { 'http://a.example/rss': rss('A') }), [
      'http://a.example/rss',
    ]);
  });

  it('may use the feed: scheme', async () => {
    const pages = { 'https://a.example/rss': rss('A') };
    assert.deepEqual(await urlsOf('feed://a.example/rss', pages), ['https://a.example/rss']);
    assert.deepEqual(await urlsOf('feed:https://a.example/rss', pages), ['https://a.example/rss']);
  });

  for (const address of [
    '',
    'not a url',
    'javascript:alert(1)',
    'ftp://a.example/',
    'https://me:pw@a.example/',
  ]) {
    it(`refuses "${address}"`, async () => {
      await assert.rejects(discover(address, web({})), /Enter a web address/);
    });
  }
});

describe('a web page', () => {
  it('gives every feed it links to, in order and once each', async () => {
    const pages = {
      'https://a.example/post': page(
        link('/rss'),
        link('/atom', 'application/atom+xml'),
        link('/rss'),
        '<link rel="stylesheet" href="/x.css">',
      ),
      'https://a.example/rss': rss('Posts'),
      'https://a.example/atom': atom('Comments', 'https://a.example/'),
    };
    const feeds = await feedsAt('https://a.example/post', web(pages));
    assert.deepEqual(
      feeds.map(({ title, feedUrl, siteUrl }) => [title, feedUrl, siteUrl]),
      [
        ['Posts', 'https://a.example/rss', 'https://a.example/post'],
        ['Comments', 'https://a.example/atom', 'https://a.example/'],
      ],
    );
  });

  it('resolves links against <base>', async () => {
    const pages = {
      'https://a.example/': page('<base href="https://b.example/blog/">', link('feed')),
      'https://b.example/blog/feed': rss('B'),
    };
    assert.deepEqual(await urlsOf('https://a.example/', pages), ['https://b.example/blog/feed']);
  });

  it('leaves out links that are broken or not feeds', async () => {
    const pages = {
      'https://a.example/': page(link('/gone'), link('/api', 'application/json'), link('/rss')),
      'https://a.example/gone': { body: rss('Old'), status: 410 },
      'https://a.example/api': '{"name":"WordPress"}',
      'https://a.example/rss': rss('A'),
    };
    assert.deepEqual(await urlsOf('https://a.example/', pages), ['https://a.example/rss']);
  });
});

describe('a page that names no feed', () => {
  const root = { 'https://a.example/': page(link('/rss')), 'https://a.example/rss': rss('A') };

  it('falls back to the root of the domain', async () => {
    const pages = { ...root, 'https://a.example/about/me': page() };
    assert.deepEqual(await urlsOf('https://a.example/about/me', pages), ['https://a.example/rss']);
  });

  it('does not look at the root when the page names a feed', async () => {
    const pages = {
      ...root,
      'https://a.example/de/': page(link('/de/rss')),
      'https://a.example/de/rss': rss('DE'),
    };
    assert.deepEqual(await urlsOf('https://a.example/de/', pages), ['https://a.example/de/rss']);
  });

  it('falls back from a missing page too', async () => {
    const pages = { ...root, 'https://a.example/old': { body: 'gone', status: 404 } };
    assert.deepEqual(await urlsOf('https://a.example/old', pages), ['https://a.example/rss']);
  });

  it('says so when the root names none either', async () => {
    const pages = { 'https://a.example/x': page(), 'https://a.example/': page() };
    await assert.rejects(
      discover('https://a.example/x', web(pages)),
      new DiscoveryError('No feed found at that address or on the front page of a.example.'),
    );
  });

  it('says so when the site cannot be reached', async () => {
    await assert.rejects(discover('a.example', web({})), /Could not reach a\.example/);
  });

  it('does not blame the address when the site refuses the connection', async () => {
    const refuse: LoadDocument = () => Promise.reject(new RefusedError('ECONNREFUSED'));
    await assert.rejects(
      discover('https://a.example/feed', refuse),
      /a\.example refused the connection\. The address may be right/,
    );
  });
});

describe('YouTube', () => {
  const YT = 'https://www.youtube.com';
  const CHANNEL_FEED = `${YT}/feeds/videos.xml?channel_id=UCme`;
  const PLAYLIST_FEED = `${YT}/feeds/videos.xml?playlist_id=PL1`;
  const WATCH = `${YT}/watch?v=abc`;
  const oembed = `${YT}/oembed?format=json&url=${encodeURIComponent(WATCH)}`;
  // The page recommends another channel before it names its own feed, as real ones do.
  const channelPage = `"channelId":"UCother"${page(link(CHANNEL_FEED))}`;
  const pages = {
    [`${YT}/@me`]: channelPage,
    [`${YT}/user/me`]: channelPage,
    [`${YT}/c/me`]: channelPage,
    [CHANNEL_FEED]: atom('Me', `${YT}/channel/UCme`),
    [PLAYLIST_FEED]: atom('My list', `${YT}/playlist?list=PL1`),
    [oembed]: JSON.stringify({ author_url: `${YT}/@me` }),
  };

  for (const address of [
    `${YT}/@me`,
    'youtube.com/@me/videos',
    'https://m.youtube.com/@me',
    `${YT}/user/me`,
    `${YT}/c/me/about`,
    `${YT}/channel/UCme`,
    `${YT}/channel/UCme/shorts`,
    WATCH,
    `${WATCH}&t=42s`,
    'https://youtu.be/abc?si=xyz',
    `${YT}/shorts/abc`,
    `${YT}/live/abc`,
    `${YT}/embed/abc`,
    `${WATCH}&list=RDabc&start_radio=1`,
    CHANNEL_FEED,
  ]) {
    it(`finds the channel's feed for ${address}`, async () => {
      assert.deepEqual(await urlsOf(address, pages), [CHANNEL_FEED]);
    });
  }

  it("finds a playlist's feed", async () => {
    assert.deepEqual(await urlsOf(`${YT}/playlist?list=PL1`, pages), [PLAYLIST_FEED]);
  });

  it('offers both the channel and the playlist for a video in a playlist', async () => {
    assert.deepEqual(await urlsOf(`${WATCH}&list=PL1`, pages), [CHANNEL_FEED, PLAYLIST_FEED]);
  });

  it('reads the video page when the video may not be embedded', async () => {
    const restricted = {
      ...pages,
      [oembed]: { body: 'Unauthorized', status: 401 },
      [WATCH]: '"channelId":"UCother","externalChannelId":"UCme"',
    };
    assert.deepEqual(await urlsOf(WATCH, restricted), [CHANNEL_FEED]);
  });

  it('says so when there is no feed', async () => {
    const missing = { [`${YT}/@nobody`]: { body: page(), status: 404 } };
    await assert.rejects(discover(`${YT}/@nobody`, web(missing)), /YouTube has no feed/);
  });
});
