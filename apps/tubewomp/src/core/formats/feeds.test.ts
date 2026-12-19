import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AtomFeed, Rss2Feed, Url } from '@wompland/domain';
import { feedTitle, parseAtom, parseRss2, serializeAtom, serializeRss2 } from './feeds.ts';

describe('feed formats', () => {
  it('round-trips an RSS 2.0 feed', () => {
    const feed: Rss2Feed = {
      title: 'News',
      link: 'https://n.example/' as Url,
      description: 'All of it',
      items: [
        {
          title: 'One',
          link: 'https://n.example/1' as Url,
          id: '1',
          published: 'Mon, 01 Dec 2026 00:00:00 GMT',
        },
      ],
    };
    assert.deepEqual(parseRss2(serializeRss2(feed)), feed);
  });

  it('round-trips an Atom feed', () => {
    const feed: AtomFeed = {
      title: 'Log',
      id: 'urn:log',
      link: 'https://l.example/' as Url,
      updated: '2026-12-01T00:00:00Z',
      items: [{ title: 'Entry', link: 'https://l.example/e' as Url, id: 'urn:e', summary: 'Hi' }],
    };
    assert.deepEqual(parseAtom(serializeAtom(feed)), feed);
  });
});

describe('feedTitle', () => {
  const rss = (title: string) => `<rss><channel><title>${title}</title></channel></rss>`;
  const atom = (title: string) => `<feed xmlns="http://www.w3.org/2005/Atom">${title}</feed>`;

  it('decodes numeric character references', () => {
    assert.equal(feedTitle(rss('Chai&#039;s Blog &#8211; &#x1F389;')), "Chai's Blog – 🎉");
  });

  it('decodes a title once, so one that shows an entity still does', () => {
    assert.equal(feedTitle(rss('What &amp;#39; means')), 'What &#39; means');
    assert.equal(feedTitle(atom('<title>Using &amp;amp;</title>')), 'Using &amp;');
  });

  it('reads an HTML title of an Atom feed as the text it shows', () => {
    assert.equal(feedTitle(atom('<title type="html">A &amp;amp; &lt;b>B&lt;/b></title>')), 'A & B');
  });
});
