import { afterEach, beforeEach, expect, it } from 'vitest';

import { openStore, type Store } from '../src/db/store.ts';
import type { IconAnswer } from '../src/icons/find-icon.ts';
import { IconKeeper } from '../src/icons/icon-keeper.ts';
import type { Site } from '../src/icons/site.ts';
import { Clock } from '../src/poll/clock.ts';
import type { OpmlOutline } from '../src/types.ts';
import { openConfig } from './support/config.ts';
import { follow } from './support/follow.ts';
import { PNG_ICON } from './support/icons.ts';

const LIST = 'https://lists.example/list.opml';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const IMAGE: IconAnswer = { kind: 'image', image: PNG_ICON };
const feed = (host: string): OpmlOutline => ({ xmlUrl: `https://${host}/feed.xml`, title: host });
const A = feed('a.example');

let now: number;
let store: Store;
let asked: Site[];
let answer: IconAnswer | Promise<IconAnswer>;
let keeper: IconKeeper;

const iso = () => new Date(now).toISOString();
const listFeeds = (...outlines: OpmlOutline[]) =>
  store.lists.recordFetched(LIST, { head: {}, outlines }, iso());
const iconOf = ({ xmlUrl }: OpmlOutline) => store.icons.forFeed(xmlUrl);
/** Whether a round `ms` from now asks for anything. The clock stays there. */
async function asksAfter(ms: number): Promise<boolean> {
  now += ms;
  asked = [];
  await keeper.checkDue();
  return asked.length > 0;
}

beforeEach(() => {
  now = Date.parse('2026-12-01T00:00:00.000Z');
  store = openStore(':memory:');
  follow(store, [LIST]);
  store.lists.sync([LIST], iso());
  asked = [];
  answer = IMAGE;
  keeper = new IconKeeper({
    store,
    config: openConfig(),
    clock: new Clock(() => new Date(now)),
    log: (message) => expect.unreachable(message),
    find: async ({ site }) => {
      asked.push(site);
      return answer;
    },
  });
});
afterEach(() => store.close());

it('asks once for the site that several feeds belong to', async () => {
  const htmlUrl = 'https://blog.example/about';
  listFeeds({ ...A, htmlUrl }, { ...feed('feeds.example'), htmlUrl });
  expect(iconOf(A)).toEqual({ kind: 'unknown' });

  await keeper.checkDue();

  expect(asked).toEqual(['https://blog.example']);
  expect(iconOf(A)).toMatchObject({ kind: 'image', image: { type: 'image/png' } });
  expect(iconOf(feed('feeds.example'))).toEqual(iconOf(A));
});

it('goes by the feed’s own address when it names no site', async () => {
  listFeeds({ ...A, htmlUrl: 'not an address' });
  await keeper.checkDue();
  expect(asked).toEqual(['https://a.example']);
});

it('asks for only a few sites at a time, and gets to them all', async () => {
  listFeeds(...Array.from({ length: 25 }, (_, i) => feed(`s${i}.example`)));
  const rounds: number[] = [];
  while (await asksAfter(1)) rounds.push(asked.length);
  expect(rounds).toEqual([10, 10, 5]);
});

it('looks again for an icon after a month', async () => {
  listFeeds(A);
  await keeper.checkDue();
  expect(await asksAfter(26 * DAY)).toBe(false);
  expect(await asksAfter(8 * DAY)).toBe(true);
});

it('remembers that a site has none, and looks again after a week', async () => {
  answer = { kind: 'none' };
  listFeeds(A);
  await keeper.checkDue();
  expect(iconOf(A)).toEqual({ kind: 'none' });
  expect(await asksAfter(6 * DAY)).toBe(false);
  expect(await asksAfter(2 * DAY)).toBe(true);
});

it('waits longer after each failure, and does not call it a site without an icon', async () => {
  answer = { kind: 'failed' };
  listFeeds(A);
  await keeper.checkDue();
  expect(iconOf(A)).toEqual({ kind: 'unknown' });
  expect(await asksAfter(1.2 * HOUR)).toBe(true);
  expect(await asksAfter(1.2 * HOUR)).toBe(false);
  expect(await asksAfter(1 * HOUR)).toBe(true);
});

it('keeps an icon while looking again fails', async () => {
  listFeeds(A);
  await keeper.checkDue();
  answer = { kind: 'failed' };
  expect(await asksAfter(40 * DAY)).toBe(true);
  expect(iconOf(A).kind).toBe('image');
});

it('drops an icon when the last feed of its site leaves the lists', async () => {
  const other = { ...feed('b.example'), htmlUrl: 'https://a.example/b/' };
  listFeeds(A, other);
  await keeper.checkDue();
  listFeeds(other);
  await keeper.checkDue();
  expect(iconOf(other).kind).toBe('image');
  listFeeds();
  await keeper.checkDue();
  expect(iconOf(other)).toEqual({ kind: 'unknown' });
});

it('records nothing once it is stopped', async () => {
  const held = Promise.withResolvers<IconAnswer>();
  answer = held.promise;
  listFeeds(A, feed('b.example'));
  void keeper.checkDue();
  const stopped = keeper.stop();
  held.resolve(IMAGE);
  await stopped;
  expect(asked).toEqual(['https://a.example']);
  expect(iconOf(A)).toEqual({ kind: 'unknown' });
});
