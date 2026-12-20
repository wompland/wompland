// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FakeServer,
  FakeSocket,
  installFakes,
  minutesAgo,
  mount,
  OPML,
  press,
  removeFakes,
  settle,
  SOCKET,
  view,
} from './harness.ts';

const A = 'https://a.example/feed.xml';
const B = 'https://b.example/feed.xml';
const C = 'https://c.example/feed.xml';

let server: FakeServer;

beforeEach(() => {
  server = installFakes();
  server.feedlist = [
    { feedUrl: A, title: 'Alpha', description: 'The first', whenUpdated: minutesAgo(90) },
    { feedUrl: B, title: 'bravo', whenUpdated: minutesAgo(5) },
    { feedUrl: C, title: 'Charlie', whenUpdated: minutesAgo(30) },
  ];
});
afterEach(removeFakes);

describe('loading', () => {
  it('lists the feeds newest first, with when each one updated', async () => {
    const root = await mount();
    expect(view.titles(root)).toEqual(['bravo', 'Charlie', 'Alpha']);
    expect(view.times(root)).toEqual(['5 min', '30 min', '1 hr']);
    expect(view.row(root, 'Alpha').querySelector('td[title]')?.getAttribute('title')).toBe(
      'The first',
    );
    expect(view.row(root, 'bravo').querySelector('[title]')).toBeNull();
    const request = server.requests[0]!;
    expect(request.href).toBe(
      `https://river.example/getfeedlistfromopml?url=${encodeURIComponent(OPML)}`,
    );
  });

  it('cuts long titles and names blank ones', async () => {
    server.feedlist = [
      { feedUrl: A, title: 'x'.repeat(70), whenUpdated: minutesAgo(1) },
      { feedUrl: B, title: '   ', whenUpdated: minutesAgo(2) },
    ];
    const root = await mount({ 'max-title-length': '20' });
    expect(view.titles(root)).toEqual([`${'x'.repeat(20)}...`, '[empty]']);
  });

  it('says it is loading until the list arrives', async () => {
    server.fetch.mockImplementationOnce(() => new Promise(() => {}));
    const root = await mount();
    expect(root.querySelector('[role="status"]')?.textContent).toMatch(/Loading/);
  });

  it('shows the server’s reason when the list cannot load', async () => {
    server.failure = { status: 403, body: { message: 'Not served here.' } };
    const root = await mount();
    const alert = root.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe('Could not load the blogroll. Not served here.');
    expect(root.querySelector('table')).toBeNull();
  });

  it('explains a missing opml attribute instead of fetching nothing', async () => {
    const element = document.createElement('river-blogroll');
    document.body.append(element);
    await settle();
    expect(element.querySelector('[role="alert"]')?.textContent).toMatch(/opml attribute/);
    expect(server.fetch).not.toHaveBeenCalled();
  });
});

describe('sorting', () => {
  it('starts on When, and flips direction on a second click', async () => {
    const root = await mount();
    const when = view.sortButton(root, 'When');
    expect(when.getAttribute('aria-pressed')).toBe('true');
    expect(when.classList.contains('selected')).toBe(true);
    when.click();
    expect(view.titles(root)).toEqual(['Alpha', 'Charlie', 'bravo']);
  });

  it('sorts titles A to Z ignoring case, untitled feeds last either way', async () => {
    server.feedlist.push({
      feedUrl: 'https://d.example/',
      title: '',
      whenUpdated: minutesAgo(1),
    });
    const root = await mount();
    const title = view.sortButton(root, 'Title');
    title.click();
    expect(view.titles(root)).toEqual(['Alpha', 'bravo', 'Charlie', '[empty]']);
    expect(title.getAttribute('aria-pressed')).toBe('true');
    expect(view.sortButton(root, 'When').getAttribute('aria-pressed')).toBe('false');
    title.click();
    expect(view.titles(root)).toEqual(['Charlie', 'bravo', 'Alpha', '[empty]']);
  });

  it('goes back to newest first when When is picked again', async () => {
    const root = await mount();
    view.sortButton(root, 'Title').click();
    view.sortButton(root, 'When').click();
    expect(view.titles(root)).toEqual(['bravo', 'Charlie', 'Alpha']);
  });

  it('remembers the order and the cursor’s feed, even when rows have moved', async () => {
    const first = await mount();
    view.sortButton(first, 'Title').click();
    press(first, 'ArrowDown');
    expect(view.cursor(first)).toBe('Charlie');
    first.remove();
    server.feedlist.push({
      feedUrl: 'https://0.example/',
      title: 'Aardvark',
      whenUpdated: minutesAgo(1),
    });
    const second = await mount();
    expect(view.titles(second)).toEqual(['Aardvark', 'Alpha', 'bravo', 'Charlie']);
    expect(view.cursor(second)).toBe('Charlie');
  });

  it('starts fresh when storage holds garbage', async () => {
    localStorage.setItem(`river-blogroll:${OPML}`, '{"sort":{"key":"evil"');
    const root = await mount();
    expect(view.titles(root)).toEqual(['bravo', 'Charlie', 'Alpha']);
    expect(view.cursor(root)).toBe('bravo');
  });
});

describe('opening a feed', () => {
  it('lets the feed’s title, each item and its date follow their own direction', async () => {
    server.items.set(A, [
      { title: 'مرحبا', link: 'https://a.example/1', pubDate: minutesAgo(5), description: '' },
    ]);
    const root = await mount();
    const row = view.row(root, 'Alpha');
    view.caret(row).click();
    await settle();
    for (const selector of ['.spTitleString', '.liFeedItem', '.spItemPubdate a'])
      expect(row.querySelector(selector)?.getAttribute('dir')).toBe('auto');
  });

  beforeEach(() => {
    server.items.set(B, [
      { title: 'A titled post', link: 'https://b.example/1', pubDate: minutesAgo(10) },
      {
        description: `<p>An untitled post that runs on ${'and on '.repeat(20)}</p>`,
        link: 'https://b.example/2',
        pubDate: minutesAgo(120),
      },
      { title: 'Ends in a question?', enclosure: { url: 'https://b.example/3.mp3' } },
      { title: 'No link at all' },
    ]);
  });

  it('shows its five newest items, each dated by a link that opens a new tab', async () => {
    const root = await mount();
    const row = view.row(root, 'bravo');
    view.caret(row).click();
    await settle();
    expect(view.caret(row).getAttribute('aria-expanded')).toBe('true');
    expect(server.itemRequests(B)[0]?.searchParams.get('maxItems')).toBe('5');
    expect(view.item(row, 0)).toEqual({
      text: 'A titled post.',
      link: {
        text: '10 mins',
        href: 'https://b.example/1',
        target: '_blank',
        rel: 'noopener',
      },
    });
  });

  it('previews untitled items from their text, and links enclosures', async () => {
    const root = await mount();
    const row = view.row(root, 'bravo');
    view.caret(row).click();
    await settle();
    const preview = view.item(row, 1).text;
    expect(preview).toMatch(/^An untitled post that runs on and on .*on\.\.\.$/);
    expect(preview.length).toBeLessThanOrEqual(103);
    const question = view.item(row, 2);
    expect(question.text).toBe('Ends in a question?');
    expect(question.link?.href).toBe('https://b.example/3.mp3');
    expect(view.item(row, 3).link).toBeNull();
  });

  it('shows no more than five items, whatever the server sends', async () => {
    server.items.set(
      A,
      Array.from({ length: 50 }, (_, i) => ({ title: `Post ${i}` })),
    );
    const root = await mount();
    view.caret(view.row(root, 'Alpha')).click();
    await settle();
    expect(view.items(view.row(root, 'Alpha'))).toHaveLength(5);
  });

  it('leaves out an item with no text and no link, and dates one with a link only', async () => {
    server.items.set(A, [
      { title: '  ', description: '<p> </p>' },
      { link: 'https://a.example/bare', pubDate: minutesAgo(3) },
    ]);
    const root = await mount();
    const row = view.row(root, 'Alpha');
    view.caret(row).click();
    await settle();
    expect(view.items(row)).toEqual([' 3 mins']);
  });

  it('closes again on a second click of the caret', async () => {
    const root = await mount();
    const row = view.row(root, 'bravo');
    view.caret(row).click();
    await settle();
    view.caret(row).click();
    expect(view.caret(row).getAttribute('aria-expanded')).toBe('false');
    expect(row.querySelector<HTMLElement>('.divNewsPod')?.hidden).toBe(true);
    expect(view.items(row)).toEqual([]);
  });

  it('says so when a feed has no recent items, or they cannot load', async () => {
    server.items.set(A, []);
    const root = await mount();
    view.caret(view.row(root, 'Alpha')).click();
    view.caret(view.row(root, 'Charlie')).click();
    await settle();
    expect(view.row(root, 'Alpha').querySelector('.divNewsPod')?.textContent).toBe(
      'No recent items.',
    );
    expect(view.row(root, 'Charlie').querySelector('[role="alert"]')).not.toBeNull();
  });

  it('moves the cursor on a first click in a row and opens it on the second', async () => {
    const root = await mount();
    const row = view.row(root, 'Charlie');
    const title = row.querySelector<HTMLElement>('.spTitleString')!;
    title.click();
    expect(view.cursor(root)).toBe('Charlie');
    expect(view.caret(row).getAttribute('aria-expanded')).toBe('false');
    title.click();
    expect(view.caret(row).getAttribute('aria-expanded')).toBe('true');
  });
});

describe('the keyboard', () => {
  it('is reachable by Tab, and moves the cursor with the arrows without wrapping', async () => {
    const root = await mount();
    expect(root.tabIndex).toBe(0);
    expect(view.cursor(root)).toBe('bravo');
    press(root, 'ArrowUp');
    expect(view.cursor(root)).toBe('bravo');
    press(root, 'ArrowDown');
    press(root, 'ArrowDown');
    press(root, 'ArrowDown');
    expect(view.cursor(root)).toBe('Alpha');
    press(root, 'ArrowUp');
    expect(view.cursor(root)).toBe('Charlie');
  });

  it('opens and closes the cursor’s feed with Return', async () => {
    const root = await mount();
    press(root, 'Enter');
    expect(view.caret(view.row(root, 'bravo')).getAttribute('aria-expanded')).toBe('true');
    press(root, 'Enter');
    expect(view.caret(view.row(root, 'bravo')).getAttribute('aria-expanded')).toBe('false');
  });

  it('leaves Return on a button or link to that control', async () => {
    const root = await mount();
    press(view.sortButton(root, 'Title'), 'Enter');
    expect(view.caret(view.row(root, 'bravo')).getAttribute('aria-expanded')).toBe('false');
  });
});

describe('live updates', () => {
  const frame = (record: unknown) => `updatedFeed\r${JSON.stringify(record)}`;

  it('moves an updated feed to the top and shows its new time and title', async () => {
    const root = await mount();
    expect(FakeSocket.latest().url).toBe(SOCKET);
    FakeSocket.latest().receive(
      frame({ feedUrl: A, title: 'Alpha, renamed', whenUpdated: minutesAgo(0) }),
    );
    expect(view.titles(root)).toEqual(['Alpha, renamed', 'bravo', 'Charlie']);
    expect(view.times(root)[0]).toBe('now');
  });

  it('refetches the items of that feed only, and only when it is open', async () => {
    server.items.set(A, [{ title: 'Old', link: 'https://a.example/1', pubDate: minutesAgo(90) }]);
    server.items.set(C, []);
    const root = await mount();
    view.caret(view.row(root, 'Alpha')).click();
    await settle();
    server.items.set(A, [{ title: 'New', link: 'https://a.example/2', pubDate: minutesAgo(0) }]);
    FakeSocket.latest().receive(frame({ feedUrl: A, whenUpdated: minutesAgo(0) }));
    FakeSocket.latest().receive(frame({ feedUrl: C, whenUpdated: minutesAgo(0) }));
    await settle();
    expect(view.items(view.row(root, 'Alpha'))).toEqual(['New. now']);
    expect(view.caret(view.row(root, 'Alpha')).getAttribute('aria-expanded')).toBe('true');
    expect(server.itemRequests(A)).toHaveLength(2);
    expect(server.itemRequests(C)).toHaveLength(0);
  });

  it.each([
    ['an unknown feed', frame({ feedUrl: 'https://unknown.example/', whenUpdated: minutesAgo(0) })],
    [
      'another verb',
      `somethingElse\r${JSON.stringify({ feedUrl: A, whenUpdated: minutesAgo(0) })}`,
    ],
    ['no separator', 'updatedFeed'],
    ['broken JSON', 'updatedFeed\r{"feedUrl":'],
    ['a JSON array', 'updatedFeed\r[]'],
    ['JSON null', 'updatedFeed\rnull'],
    ['a numeric feedUrl', frame({ feedUrl: 5, whenUpdated: minutesAgo(0) })],
    ['an unparseable date', frame({ feedUrl: A, whenUpdated: 'yesterday-ish' })],
    ['a binary frame', new ArrayBuffer(8)],
  ])('ignores a frame with %s', async (_, data) => {
    const root = await mount();
    FakeSocket.latest().receive(data);
    expect(view.titles(root)).toEqual(['bravo', 'Charlie', 'Alpha']);
    expect(view.times(root)).toEqual(['5 min', '30 min', '1 hr']);
  });

  it('reconnects after a drop, waiting longer each time up to a minute', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(1);
    await mount();
    const waits: number[] = [];
    for (let attempt = 0; attempt < 9; attempt++) {
      const before = FakeSocket.opened.length;
      FakeSocket.latest().drop();
      const started = Date.now();
      while (FakeSocket.opened.length === before) vi.advanceTimersByTime(250);
      waits.push(Date.now() - started);
    }
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
  });

  it('closes the socket and stops every timer when removed from the page', async () => {
    const root = await mount();
    const socket = FakeSocket.latest();
    root.remove();
    expect(socket.closed).toBe(true);
    socket.drop();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the clock', () => {
  it('advances the times every minute', async () => {
    const root = await mount();
    vi.advanceTimersByTime(60_000);
    expect(view.times(root)).toEqual(['6 min', '31 min', '1 hr']);
  });
});

describe('hostile feeds', () => {
  const evil = '<img src=x onerror="window.pwned=1">';

  it('shows titles and descriptions as text, decoding entities and dropping tags', async () => {
    const title = `Tom &amp; Jerry ${evil}`;
    const description = `Cats &lt;3 mice ${evil}`;
    server.feedlist = [{ feedUrl: A, title, description, whenUpdated: minutesAgo(1) }];
    server.items.set(A, [
      { description: `Hello ${evil}` },
      { title: `&quot;Quoted&quot; <b>bold</b> ${evil}` },
    ]);
    const root = await mount();
    expect(view.titles(root)).toEqual(['Tom & Jerry']);
    const row = view.row(root, 'Tom & Jerry');
    expect(row.querySelector('td[title]')?.getAttribute('title')).toBe('Cats <3 mice');
    view.caret(row).click();
    await settle();
    expect(view.items(row)).toEqual(['Hello. ', '"Quoted" bold. ']);
    expect(root.querySelector('img, b, script')).toBeNull();
  });

  it('decodes numeric and typographic references, and keeps unknown ones', async () => {
    server.feedlist = [
      {
        feedUrl: A,
        title: `Dave&rsquo;s &ldquo;notes&rdquo;&hellip; &#8212; &#x2603;&nbsp;<title>Feed</title> &bogus; &#0;`,
        whenUpdated: minutesAgo(1),
      },
    ];
    const root = await mount({ 'max-title-length': '200' });
    expect(view.titles(root)).toEqual(['Dave’s “notes”… — ☃ Feed &bogus; \ufffd']);
  });

  // A page that requires Trusted Types makes DOMParser throw on a plain string.
  it('reads feed text without DOMParser, as a Trusted Types page requires', async () => {
    vi.stubGlobal(
      'DOMParser',
      class {
        parseFromString() {
          throw new TypeError('This document requires TrustedHTML assignment.');
        }
      },
    );
    server.feedlist = [{ feedUrl: A, title: 'Tom &amp; Jerry', whenUpdated: minutesAgo(1) }];
    server.items.set(A, [{ title: '<b>Bold</b> move' }]);
    const root = await mount();
    expect(view.titles(root)).toEqual(['Tom & Jerry']);
    view.caret(view.row(root, 'Tom & Jerry')).click();
    await settle();
    expect(view.items(root)).toEqual(['Bold move. ']);
  });

  it('shows a live update’s title as text too', async () => {
    const root = await mount();
    FakeSocket.latest().receive(
      `updatedFeed\r${JSON.stringify({ feedUrl: A, title: `A &amp; B ${evil}`, whenUpdated: minutesAgo(0) })}`,
    );
    expect(view.titles(root)[0]).toBe('A & B');
    expect(root.querySelector('img')).toBeNull();
  });

  it('never links to anything but http(s)', async () => {
    server.items.set(A, [
      { title: 'js', link: 'javascript:alert(1)', pubDate: minutesAgo(1) },
      { title: 'data', link: 'data:text/html,<script>alert(1)</script>' },
      { title: 'enclosure', enclosure: { url: 'javascript:alert(1)' } },
      { title: 'relative', link: '/path' },
    ]);
    const root = await mount();
    view.caret(view.row(root, 'Alpha')).click();
    await settle();
    expect(view.row(root, 'Alpha').querySelectorAll('.liFeedItem')).toHaveLength(4);
    expect(view.row(root, 'Alpha').querySelector('a')).toBeNull();
  });

  it('shows a hostile error message from the server as text', async () => {
    server.failure = { status: 500, body: { message: evil } };
    const root = await mount();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(evil);
    expect(root.querySelector('img')).toBeNull();
  });
});
