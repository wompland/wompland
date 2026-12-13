// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FakeServer,
  FakeSocket,
  installFakes,
  minutesAgo,
  mount,
  removeFakes,
  settle,
  view,
} from './harness.ts';

const A = 'https://a.example/feed.xml';
const B = 'https://b.example/feed.xml';
const BROKEN = 'https://broken.example/feed.xml';
const NEW = 'https://new.example/feed.xml';
const QUIET = 'https://quiet.example/feed.xml';

const NEVER_READ = 'river-feed--never-updated';

let server: FakeServer;

beforeEach(() => {
  server = installFakes();
  server.feedlist = [
    { feedUrl: BROKEN, title: 'Broken', errorString: 'The server answered 404.' },
    { feedUrl: A, title: 'Alpha', whenUpdated: minutesAgo(90) },
    { feedUrl: NEW, title: 'Newcomer' },
    { feedUrl: B, title: 'bravo', whenUpdated: minutesAgo(5) },
    { feedUrl: QUIET, title: 'Quiet', whenChecked: minutesAgo(3) },
  ];
});
afterEach(removeFakes);

const tooltip = (row: Element) =>
  row.querySelector('.tdBlogrollFeedTitle')?.getAttribute('title') ?? null;

const frame = (record: unknown) => `updatedFeed\r${JSON.stringify(record)}`;

const listRequests = () =>
  server.fetch.mock.calls.filter(([input]) => new URL(input).pathname === '/getfeedlistfromopml');

function changeFeed(feedUrl: string, record: Record<string, unknown>) {
  server.feedlist = server.feedlist.map((feed) =>
    (feed as { feedUrl: string }).feedUrl === feedUrl ? { feedUrl, ...record } : feed,
  );
}

async function reconnect() {
  FakeSocket.latest().drop();
  await vi.advanceTimersByTimeAsync(1_000);
  FakeSocket.latest().open();
  await settle();
}

describe('a feed River has never read', () => {
  it('gets a row with no time, after every feed that has one', async () => {
    const root = await mount();
    expect(view.titles(root)).toEqual(['bravo', 'Alpha', 'Broken', 'Newcomer', 'Quiet']);
    expect(view.times(root)).toEqual(['5 min', '1 hr', '', '', '']);
  });

  it('stays last when When is flipped to oldest first', async () => {
    const root = await mount();
    view.sortButton(root, 'When').click();
    expect(view.titles(root)).toEqual(['Alpha', 'bravo', 'Broken', 'Newcomer', 'Quiet']);
  });

  it('sorts among the others by title, in both directions', async () => {
    const root = await mount();
    view.sortButton(root, 'Title').click();
    expect(view.titles(root)).toEqual(['Alpha', 'bravo', 'Broken', 'Newcomer', 'Quiet']);
    view.sortButton(root, 'Title').click();
    expect(view.titles(root)).toEqual(['Quiet', 'Newcomer', 'Broken', 'bravo', 'Alpha']);
  });

  it('is marked, and says why in its tooltip', async () => {
    const root = await mount();
    const broken = view.row(root, 'Broken');
    expect(broken.classList.contains(NEVER_READ)).toBe(true);
    expect(tooltip(broken)).toBe('River could not read this feed: The server answered 404.');
    expect(tooltip(view.row(root, 'Newcomer'))).toBe('River has not read this feed yet.');
    expect(tooltip(view.row(root, 'Quiet'))).toBe(
      'River read this feed and found no recent posts.',
    );
    expect(view.row(root, 'Alpha').classList.contains(NEVER_READ)).toBe(false);
  });

  it('becomes an ordinary row when a live update says it updated', async () => {
    const root = await mount();
    FakeSocket.latest().receive(frame({ feedUrl: BROKEN, whenUpdated: minutesAgo(0) }));
    const broken = view.row(root, 'Broken');
    expect(view.titles(root)[0]).toBe('Broken');
    expect(view.times(root)[0]).toBe('now');
    expect(broken.classList.contains(NEVER_READ)).toBe(false);
    expect(tooltip(broken)).toBeNull();
  });
});

describe('catching up after the socket reconnects', () => {
  it('reads the list again, past the browser cache, only on a reconnect', async () => {
    await mount();
    FakeSocket.latest().open();
    await settle();
    expect(listRequests()).toHaveLength(1);
    await reconnect();
    expect(listRequests()).toHaveLength(2);
    expect(listRequests()[1]?.[1]?.cache).toBe('no-cache');
  });

  it('reads the list again when its first connection opens only after failing', async () => {
    const root = await mount();
    changeFeed(NEW, { title: 'Newcomer', whenUpdated: minutesAgo(1) });
    FakeSocket.latest().drop();
    await vi.advanceTimersByTimeAsync(1_000);
    FakeSocket.latest().open();
    await settle();
    expect(listRequests()).toHaveLength(2);
    expect(view.titles(root)[0]).toBe('Newcomer');
  });

  it('keeps a feed among its ties when an update leaves its place in the order alone', async () => {
    const root = await mount();
    FakeSocket.latest().open();
    changeFeed(BROKEN, {
      title: 'Broken',
      whenChecked: minutesAgo(1),
      errorString: 'The server answered 500.',
    });
    await reconnect();
    expect(view.titles(root)).toEqual(['bravo', 'Alpha', 'Broken', 'Newcomer', 'Quiet']);
  });

  it('shows the updates it missed while the socket was down', async () => {
    const root = await mount();
    FakeSocket.latest().open();
    changeFeed(NEW, { title: 'Newcomer', whenUpdated: minutesAgo(1) });
    changeFeed(A, { title: 'Alpha', whenUpdated: minutesAgo(10) });
    await reconnect();
    expect(view.titles(root)).toEqual(['Newcomer', 'bravo', 'Alpha', 'Broken', 'Quiet']);
    expect(view.times(root).slice(0, 3)).toEqual(['1 min', '5 min', '10 min']);
    expect(view.row(root, 'Newcomer').classList.contains(NEVER_READ)).toBe(false);
  });

  it('keeps a live update that is newer than the list answering after it', async () => {
    const root = await mount();
    FakeSocket.latest().open();
    server.held = [];
    await reconnect();
    FakeSocket.latest().receive(
      frame({ feedUrl: A, title: 'Alpha, live', whenUpdated: minutesAgo(0) }),
    );
    for (const release of server.held.splice(0)) release();
    await settle();
    expect(view.titles(root)[0]).toBe('Alpha, live');
    expect(view.times(root)[0]).toBe('now');
  });

  it('refreshes why a feed has no posts', async () => {
    const root = await mount();
    FakeSocket.latest().open();
    changeFeed(NEW, {
      title: 'Newcomer',
      whenChecked: minutesAgo(1),
      errorString: 'The server answered 500.',
    });
    await reconnect();
    expect(tooltip(view.row(root, 'Newcomer'))).toBe(
      'River could not read this feed: The server answered 500.',
    );
  });

  it('leaves an open feed alone when the list has nothing newer for it', async () => {
    server.items.set(A, [{ title: 'Post', link: 'https://a.example/1' }]);
    const root = await mount();
    FakeSocket.latest().open();
    view.caret(view.row(root, 'Alpha')).click();
    await settle();
    await reconnect();
    expect(server.itemRequests(A)).toHaveLength(1);
  });

  it('keeps the rows as they were when the list cannot load', async () => {
    const root = await mount();
    FakeSocket.latest().open();
    server.failure = { status: 500, body: null };
    await reconnect();
    expect(view.titles(root)).toEqual(['bravo', 'Alpha', 'Broken', 'Newcomer', 'Quiet']);
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });
});
