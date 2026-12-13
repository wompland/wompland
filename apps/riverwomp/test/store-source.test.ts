import MarkdownIt from 'markdown-it';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openStore } from '../src/db/store.ts';
import { parseFeed } from '../src/parse/feed.ts';
import { MAX_SOURCE_FIELD_LENGTH, MAX_STORED_HTML_LENGTH } from '../src/parse/limits.ts';
import type { ParsedItem } from '../src/types.ts';

const LIST = 'https://example.com/list.opml';
const A = 'https://a.example/feed.xml';
const at = (hour: number) => `2026-11-02T0${hour}:00:00.000Z`;

function open() {
  const store = openStore(':memory:');
  store.lists.sync([LIST], at(0));
  store.lists.recordFetched(LIST, { head: {}, outlines: [{ xmlUrl: A, title: 'A' }] }, at(0));
  return store;
}

type TestStore = ReturnType<typeof open>;
/** Stores one fetch of the feed. Returns how many items it added or changed. */
const fetched = (store: TestStore, hour: number, items: ParsedItem[]) =>
  store.feeds.recordFetched(
    A,
    { items },
    { now: at(hour), nextCheckAt: at(hour), oldestAllowed: at(0) },
  );
const sent = (store: TestStore) => store.items.forFeed(A, 50);
const shown = (store: TestStore) => store.items.riverRows(LIST, at(0), 50);
const post = (guid: string, fields: Partial<ParsedItem>): ParsedItem => ({
  guid,
  pubDate: at(0),
  ...fields,
});

afterEach(() => vi.restoreAllMocks());

describe('an item that has a source field and no description', () => {
  const described = (fields: Partial<ParsedItem>) => {
    const store = open();
    fetched(store, 1, [post('g', fields)]);
    const [item] = sent(store);
    const [row] = shown(store);
    store.close();
    return { description: item?.description, body: row?.body ?? '' };
  };

  it('is described by its markdown as sanitized HTML, for clients that read descriptions', () => {
    const markdowntext = 'Hi *there* <script>alert(1)</script>';
    expect(described({ markdowntext }).description).toBe('<p>Hi <em>there</em> </p>');
  });

  it('is described by its outline, without the classes only River’s page styles', () => {
    const outline = { text: 'Top', subs: [{ text: 'One <b>bold</b>' }] };
    expect(described({ outline }).description).toBe(
      '<div><div><span>Top</span></div><ul><li>One <b>bold</b></li></ul></div>',
    );
  });

  it('is described by the field its body shows: the outline, when it has both', () => {
    const { description, body } = described({
      markdowntext: 'From the markdown',
      outline: { text: 'From the outline' },
    });
    expect(body).toContain('From the outline');
    expect(description).toBe('<div><b>From the outline</b></div>');
  });

  it('has an empty description when the field renders nothing', () => {
    expect(described({ markdowntext: '<script>alert(1)</script>' }).description).toBe('');
  });

  it(`is described in at most ${MAX_STORED_HTML_LENGTH} characters, as text past them`, () => {
    const markdowntext = '**word** '.repeat(MAX_SOURCE_FIELD_LENGTH / 9);
    const { description = '' } = described({ markdowntext });
    expect(description).toHaveLength(MAX_STORED_HTML_LENGTH);
    expect(description).toMatch(/^(word )+w?o?r?d?$/);
  });
});

describe('an item that has a source field and a description', () => {
  it('keeps the feed’s description', () => {
    const store = open();
    fetched(store, 1, [post('g', { description: 'D', markdowntext: 'Hi *there*' })]);
    expect(sent(store)[0]?.description).toBe('D');
    store.close();
  });
});

describe('the renders a fetch takes', () => {
  const renders = () => vi.spyOn(MarkdownIt.prototype, 'parse');
  const marked = [
    post('only', { markdowntext: 'Only *markdown*' }),
    post('both', { description: 'D', markdowntext: 'And a *description*' }),
  ];

  it('are one for each new item, for its body and its description alike', () => {
    const store = open();
    const parse = renders();
    fetched(store, 1, marked);
    expect(parse).toHaveBeenCalledTimes(2);
    store.close();
  });

  it('are none when the fetch sends the items it sent before', () => {
    const store = open();
    fetched(store, 1, marked);
    const parse = renders();
    expect(fetched(store, 2, marked)).toBe(0);
    expect(parse).not.toHaveBeenCalled();
    store.close();
  });

  it('are one when one item changed', () => {
    const store = open();
    fetched(store, 1, marked);
    const parse = renders();
    const edited = [marked[0]!, { ...marked[1]!, markdowntext: 'Edited' }];
    expect(fetched(store, 2, edited)).toBe(1);
    expect(parse).toHaveBeenCalledTimes(1);
    store.close();
  });

  it('are none for a feed parsed and stored a second time', () => {
    const xml =
      '<rss version="2.0" xmlns:source="http://source.scripting.com/"><channel><title>t</title>' +
      '<item><source:markdown>No guid, link or *description*</source:markdown></item>' +
      '<item><guid>1</guid><source:markdown>Only *markdown*</source:markdown></item>' +
      '</channel></rss>';
    const parsed = () => parseFeed(xml, { contentType: 'application/rss+xml', baseUrl: A }).items;
    const store = open();
    expect(fetched(store, 1, parsed())).toBe(2);
    const parse = renders();
    expect(fetched(store, 2, parsed())).toBe(0);
    expect(parse).not.toHaveBeenCalled();
    store.close();
  });
});

describe('the source fields of one fetch', () => {
  it('are rendered for every new item, however many it sends', () => {
    const store = open();
    const full = `${'\n'.repeat(MAX_SOURCE_FIELD_LENGTH - 1)}m`;
    const items = Array.from({ length: 6 }, (_, n) =>
      post(`${n}`, { title: `${n}`, description: 'Kept', markdowntext: full }),
    );
    fetched(store, 1, items);
    const bodies = shown(store).map((row) => row.body ?? '');
    expect(bodies.filter((body) => body.includes('divMarkdownGeneratedText'))).toHaveLength(6);
    store.close();
  });
});
