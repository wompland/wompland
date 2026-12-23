import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { OpmlSubscriptionList, Url } from '@wompland/domain';
import { fixture } from '../testing.ts';
import { parseOpml, serializeOpml } from './opml.ts';

const list: OpmlSubscriptionList = {
  title: 'Friends & <family>',
  subscriptions: [
    {
      title: 'Tom & "Jerry"',
      feedUrl: 'https://t.example/feed?a=1&b=2' as Url,
      siteUrl: 'https://t.example/' as Url,
    },
    { title: 'Plain', feedUrl: 'https://p.example/rss' as Url },
  ],
};

describe('OPML serialization', () => {
  it('writes an OPML 2.0 document with one rss outline per subscription', () => {
    assert.equal(
      serializeOpml(list),
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<opml version="2.0">',
        '  <head>',
        '    <title>Friends &amp; &lt;family&gt;</title>',
        '  </head>',
        '  <body>',
        '    <outline type="rss" text="Tom &amp; &quot;Jerry&quot;" title="Tom &amp; &quot;Jerry&quot;" xmlUrl="https://t.example/feed?a=1&amp;b=2" htmlUrl="https://t.example/"/>',
        '    <outline type="rss" text="Plain" title="Plain" xmlUrl="https://p.example/rss"/>',
        '  </body>',
        '</opml>',
        '',
      ].join('\n'),
    );
  });

  it('names the cloud server when there is one', () => {
    const opml = serializeOpml(list, 'https://cloud.example/pleaseNotify');
    assert.match(opml, /<opml version="2.0" xmlns:source="https:\/\/source\.scripting\.com\/">/);
    assert.match(opml, /<source:cloud>https:\/\/cloud\.example\/pleaseNotify<\/source:cloud>/);
    assert.deepEqual(parseOpml(opml), list);
  });

  it('reads back what it writes', () => {
    assert.deepEqual(parseOpml(serializeOpml(list)), list);
  });

  it('reads back a list with no subscriptions', () => {
    const empty: OpmlSubscriptionList = { title: 'Empty', subscriptions: [] };
    assert.deepEqual(parseOpml(serializeOpml(empty)), empty);
  });

  it('refuses a document with no body', () => {
    assert.throws(
      () => parseOpml('<opml version="2.0"><head><title>L</title></head></opml>'),
      /Expected a <body> element/,
    );
  });

  it('reads nested outlines as one flat list', () => {
    assert.deepEqual(parseOpml(fixture('subscriptions.opml')), {
      title: 'Shared list',
      subscriptions: [
        {
          title: 'Alice',
          feedUrl: 'https://alice.example/feed.xml',
          siteUrl: 'https://alice.example/',
        },
        { title: 'Bob & Co', feedUrl: 'https://bob.example/atom.xml' },
        { title: 'Carol', feedUrl: 'https://carol.example/rss' },
      ],
    });
  });

  it('decodes numeric character references in titles and addresses', () => {
    const { subscriptions } = parseOpml(
      '<opml><head><title>L</title></head><body><outline text="Chai&#039;s" xmlUrl="https://c.example/?a=1&#038;b=2"/></body></opml>',
    );
    assert.deepEqual(subscriptions, [{ title: "Chai's", feedUrl: 'https://c.example/?a=1&b=2' }]);
  });
});
