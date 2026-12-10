import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AtomFeed, Rss2Feed, Url } from '@wompland/domain';
import { parseAtom, parseRss2, serializeAtom, serializeRss2 } from './feeds.ts';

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
