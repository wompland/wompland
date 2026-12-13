import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { parseFeed } from '../../src/parse/feed.ts';

const fixture = (name: string) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-12T12:00:00.000Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('parseFeed with real feeds', () => {
  it('reads RSS 2.0 from Scripting News, including its rssCloud endpoint and titleless items', () => {
    const feed = parseFeed(fixture('scripting-rss.xml'), {
      contentType: 'application/rss+xml',
      baseUrl: 'http://scripting.com/rss.xml',
    });
    expect(feed).toMatchObject({
      title: 'Scripting News',
      link: 'http://scripting.com/',
      pubDate: '2026-11-11T18:55:07.000Z',
      cloud: { url: 'http://rpc.rsscloud.io:5337/pleaseNotify', protocol: 'http-post' },
    });
    expect(feed.items).toHaveLength(3);
    const [first, second] = feed.items;
    expect(first?.title).toBeUndefined();
    expect(first?.guid).toBe('http://scripting.com/2026/11/11.html#a185507');
    expect(first?.description).toMatch(
      /^<a href="https:\/\/mastodon.social\/@davew\/117599300901987751">Braintrust query<\/a>/,
    );
    expect(second).toMatchObject({
      title: 'Listen to Bernie',
      pubDate: '2026-11-11T14:05:35.000Z',
    });
  });

  it('reads RSS 1.0 (RDF) from Planet Debian with dc:date timestamps', () => {
    const feed = parseFeed(fixture('debian-rss10.xml'), {
      contentType: 'application/rdf+xml',
      baseUrl: 'https://planet.debian.org/rss10.xml',
    });
    expect(feed).toMatchObject({
      title: 'Planet Debian',
      link: 'https://planet.debian.org/',
    });
    expect(feed.items).toHaveLength(3);
    expect(feed.items[0]).toMatchObject({
      guid: 'tag:www.chiark.greenend.org.uk,2026-11-11:/~cjwatson/blog/activity-2026-10.html',
      title: 'Colin Watson: Free software activity in October 2026',
      link: 'https://www.chiark.greenend.org.uk/~cjwatson/blog/activity-2026-10.html',
      pubDate: '2026-11-11T10:01:03.000Z',
    });
    expect(feed.items[0]?.description).toContain('<p>My Debian contributions');
  });

  it('reads Atom from xkcd', () => {
    const feed = parseFeed(fixture('xkcd-atom.xml'), {
      contentType: 'application/atom+xml',
      baseUrl: 'https://xkcd.com/atom.xml',
    });
    expect(feed).toMatchObject({
      title: 'xkcd.com',
      link: 'https://xkcd.com/',
      pubDate: '2026-11-11T00:00:00.000Z',
    });
    expect(feed.items).toHaveLength(4);
    expect(feed.items[0]).toMatchObject({
      guid: 'https://xkcd.com/3323/',
      title: 'Meteor Fear',
      link: 'https://xkcd.com/3323/',
      pubDate: '2026-11-11T00:00:00.000Z',
    });
    expect(feed.items[0]?.description).toMatch(
      /^<img src="https:\/\/imgs.xkcd.com\/comics\/meteor_fear.png"/,
    );
  });

  it('takes a YouTube thumbnail from media:group as an image enclosure', () => {
    const feed = parseFeed(fixture('youtube-atom.xml'), {
      contentType: 'text/xml; charset=UTF-8',
      baseUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCYO_jab_esuFRV4b17AJtAw',
    });
    expect(feed.self).toBe(
      'http://www.youtube.com/feeds/videos.xml?channel_id=UCYO_jab_esuFRV4b17AJtAw',
    );
    expect(feed.items[0]?.enclosure).toEqual({
      url: 'https://i3.ytimg.com/vi/V_uq3v6xK-4/hqdefault.jpg',
      type: 'image/*',
    });
  });

  it('reads JSON Feed from jsonfeed.org', () => {
    const feed = parseFeed(fixture('jsonfeed.json'), {
      contentType: 'application/feed+json',
      baseUrl: 'https://www.jsonfeed.org/feed.json',
    });
    expect(feed).toMatchObject({
      title: 'JSON Feed',
      link: 'https://www.jsonfeed.org/',
      self: 'https://www.jsonfeed.org/feed.json',
    });
    expect(feed.items[0]).toMatchObject({
      guid: 'http://jsonfeed.micro.blog/2020/08/07/json-feed-version.html',
      title: 'JSON Feed version 1.1',
      link: 'https://www.jsonfeed.org/2020/08/07/json-feed-version.html',
      pubDate: '2020-08-07T16:44:36.000Z',
    });
    expect(feed.items[0]?.description).toMatch(
      /^<p>We’ve updated the spec to <a href="https:\/\/jsonfeed.org\/version\/1.1">/,
    );
  });

  it('reads the WebSub hub and self from a WordPress feed, and media:content images', () => {
    const feed = parseFeed(fixture('wordpress-websub.xml'), {
      contentType: 'application/rss+xml; charset=UTF-8',
      baseUrl: 'https://wordpress.com/blog/feed/',
    });
    expect(feed).toMatchObject({
      title: 'WordPress.com Blog',
      hub: 'https://wordpress.com/blog/?pushpress=hub',
      self: 'https://wordpress.com/blog/feed/',
      pubDate: '2026-11-11T22:20:17.000Z',
    });
    expect(feed.items[0]).toMatchObject({
      guid: 'http://en.blog.wordpress.com/?p=94812',
      enclosure: {
        url: 'https://en-blog.files.wordpress.com/2026/11/start-a-newsletter-with-chatgpt-and-claude-header.jpg',
      },
    });
  });

  it('prefers the hub in the document over the Link header', () => {
    const feed = parseFeed(fixture('wordpress-websub.xml'), {
      contentType: 'application/rss+xml',
      baseUrl: 'https://wordpress.com/blog/feed/',
      linkHeader:
        '<https://header-hub.example/>; rel="hub", <https://header.example/self>; rel="self"',
    });
    expect(feed.hub).toBe('https://wordpress.com/blog/?pushpress=hub');
    expect(feed.self).toBe('https://wordpress.com/blog/feed/');
  });
});
