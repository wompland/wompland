import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Url } from '@wompland/domain';

import { NotOpmlError, readOpml } from '../src/opml/read-opml.ts';
import { writeOpml } from '../src/opml/write-opml.ts';

const url = (text: string) => text as Url;
const dates = { created: new Date(0), modified: new Date(86_400_000) };

describe('writeOpml', () => {
  it('gives back every list it wrote, whatever the titles hold', () => {
    const list = {
      title: 'Tom & "Ann" <3',
      subscriptions: [
        { title: 'Ünï & <b>"x"</b> \'y\' 🎉', feedUrl: url('https://a.example/f?a=1&b=2') },
        { title: 'B', feedUrl: url('https://b.example/'), siteUrl: url('https://b.example/home') },
      ],
    };
    assert.deepEqual(readOpml(writeOpml(list, dates)), list);
  });

  it('writes an empty list, with its dates', () => {
    const xml = writeOpml({ title: 'Empty', subscriptions: [] }, dates);
    assert.match(xml, /<dateModified>Fri, 02 Jan 1970 00:00:00 GMT<\/dateModified>/);
    assert.deepEqual(readOpml(xml).subscriptions, []);
  });

  it('names the cloud server only when there is one', () => {
    const list = { title: 'L', subscriptions: [] };
    const pleaseNotifyUrl = 'https://cloud.example/pleaseNotify?a&b';
    assert.match(
      writeOpml(list, { ...dates, pleaseNotifyUrl }),
      /<source:cloud>https:\/\/cloud\.example\/pleaseNotify\?a&amp;b<\/source:cloud>/,
    );
    assert.doesNotMatch(writeOpml(list, dates), /source:cloud/);
  });

  it('leaves out characters XML cannot hold', () => {
    const xml = writeOpml({ title: 'a\0b\x1Bc\uD800', subscriptions: [] }, dates);
    assert.match(xml, /<title>abc\uFFFD<\/title>/);
  });
});

describe('readOpml', () => {
  it('reads feeds from any depth, and attribute names in any case', () => {
    const { title, subscriptions } = readOpml(`<?xml version="1.0"?><opml version="1.0">
      <head><title>Mine</title></head><body>
        <outline text="Folder"><outline text="A" xmlUrl="https://a.example/rss"/></outline>
        <outline title="B" text="b" xmlurl="https://b.example/rss" htmlurl="https://b.example/"/>
        <outline xmlUrl="https://c.example/rss"/>
      </body></opml>`);
    assert.equal(title, 'Mine');
    assert.deepEqual(subscriptions, [
      { title: 'A', feedUrl: 'https://a.example/rss' },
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

  for (const text of ['', 'hello', '<html><body></body></html>', '<opml', '{"a":1}']) {
    it(`refuses ${JSON.stringify(text)}`, () => assert.throws(() => readOpml(text), NotOpmlError));
  }
});
