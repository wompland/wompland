import { describe, expect, it } from 'vitest';

import { sectionRiver } from '../src/http/river.ts';
import type { ItemRecord } from '../src/types.ts';

let nextId = 1;
function item(feedUrl: string, whenReceived: string): ItemRecord {
  return {
    id: nextId++,
    feedUrl,
    guid: String(nextId),
    description: '',
    pubDate: whenReceived,
    whenReceived,
    whenUpdated: whenReceived,
    likes: [],
    ctLikes: 0,
    metadata: {},
  };
}

describe('sectionRiver', () => {
  it('starts a new section whenever the feed changes, so a feed can recur', () => {
    const items = [
      item('a', '2026-11-12T05:00:00Z'),
      item('a', '2026-11-12T04:00:00Z'),
      item('b', '2026-11-12T03:00:00Z'),
      item('a', '2026-11-12T02:00:00Z'),
    ];
    const sections = sectionRiver(items);
    expect(sections.map((s) => [s.feedUrl, s.whenReceived, s.items.length])).toEqual([
      ['a', '2026-11-12T05:00:00Z', 2],
      ['b', '2026-11-12T03:00:00Z', 1],
      ['a', '2026-11-12T02:00:00Z', 1],
    ]);
    expect(sections.flatMap((s) => s.items)).toEqual(items);
  });

  it('returns no sections for no items', () => {
    expect(sectionRiver([])).toEqual([]);
  });
});
