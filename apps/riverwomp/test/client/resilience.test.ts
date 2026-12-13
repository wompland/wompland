// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FakeServer,
  FakeSocket,
  installFakes,
  minutesAgo,
  mount,
  OPML,
  removeFakes,
  SERVER,
  settle,
  SOCKET,
  view,
} from './harness.ts';
import { RiverBlogroll } from '../../public/client/river-blogroll.js';

const A = 'https://a.example/feed.xml';
const B = 'https://b.example/feed.xml';

const frame = (record: unknown) => `updatedFeed\r${JSON.stringify(record)}`;
const touch = (feedUrl: string) =>
  FakeSocket.latest().receive(frame({ feedUrl, whenUpdated: minutesAgo(0) }));

let server: FakeServer;

beforeEach(() => {
  server = installFakes();
  server.feedlist = [
    { feedUrl: A, title: 'Alpha', whenUpdated: minutesAgo(90) },
    { feedUrl: B, title: 'bravo', whenUpdated: minutesAgo(5) },
  ];
  server.items.set(A, [{ title: 'Old', link: 'https://a.example/1' }]);
});
afterEach(removeFakes);

/** Opens Alpha while its first answer is held back. */
async function openAlphaHeld() {
  const root = await mount();
  server.held = [];
  view.caret(view.row(root, 'Alpha')).click();
  await settle();
  return { root, alpha: view.row(root, 'Alpha'), held: server.held };
}

async function release(held: (() => void)[], index: number) {
  held[index]!();
  await settle();
}

describe('a socket that cannot be created', () => {
  it('keeps the list and its clock, and keeps retrying with backoff', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(1);
    FakeSocket.refuse = new DOMException('Insecure WebSocket', 'SecurityError');
    const root = await mount({ socket: 'ws://river.example/_ws/' });
    expect(view.titles(root)).toEqual(['bravo', 'Alpha']);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    vi.advanceTimersByTime(1_000);
    expect(FakeSocket.attempts).toBe(2);
    vi.advanceTimersByTime(2_000);
    expect(FakeSocket.attempts).toBe(3);
    FakeSocket.refuse = null;
    vi.advanceTimersByTime(4_000);
    touch(A);
    expect(view.titles(root)).toEqual(['Alpha', 'bravo']);
    expect(view.times(root)).toEqual(['now', '5 min']);
  });
});

describe('a server that accepts and then drops every connection', () => {
  it('is retried with growing waits, and a lasting connection resets them', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(1);
    await mount();
    const waitAfterDrop = (openFor: number) => {
      const socket = FakeSocket.latest();
      socket.open();
      vi.advanceTimersByTime(openFor);
      socket.drop();
      const started = Date.now();
      while (FakeSocket.latest() === socket) vi.advanceTimersByTime(250);
      return Date.now() - started;
    };
    const waits = Array.from({ length: 7 }, () => waitAfterDrop(10));
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000]);
    expect(waitAfterDrop(30_000)).toBe(1000);
  });
});

describe('socket updates to an open feed', () => {
  it('coalesce into one request in flight and one after it', async () => {
    const { alpha, held } = await openAlphaHeld();
    for (let i = 0; i < 500; i++) touch(A);
    expect(server.itemRequests(A)).toHaveLength(1);
    server.items.set(A, [{ title: 'New', link: 'https://a.example/2' }]);
    await release(held, 0);
    expect(server.itemRequests(A)).toHaveLength(2);
    await release(held, 1);
    expect(server.itemRequests(A)).toHaveLength(2);
    expect(view.items(alpha)).toEqual(['New. Link']);
  });

  it('keep the shown items when a refresh fails', async () => {
    const root = await mount();
    const alpha = view.row(root, 'Alpha');
    view.caret(alpha).click();
    await settle();
    server.failure = { status: 503, body: { message: 'Busy.' } };
    touch(A);
    await settle();
    expect(view.items(alpha)).toEqual(['Old. Link']);
    expect(alpha.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('removing the element', () => {
  it('aborts an item fetch still in flight', async () => {
    const { root } = await openAlphaHeld();
    const itemFetch = server.signals.at(-1);
    root.remove();
    expect(itemFetch?.aborted).toBe(true);
  });
});

describe('races', () => {
  it('shows the newest items when an update lands during a slow first load', async () => {
    const { alpha, held } = await openAlphaHeld();
    server.items.set(A, [{ title: 'New', link: 'https://a.example/2' }]);
    touch(A);
    await release(held, 0);
    await release(held, 1);
    expect(view.items(alpha)).toEqual(['New. Link']);
  });

  it('drops the answer to a request that a close and reopen superseded', async () => {
    const { alpha, held } = await openAlphaHeld();
    view.caret(alpha).click();
    expect(server.signals.at(-1)?.aborted).toBe(true);
    server.items.set(A, [{ title: 'New', link: 'https://a.example/2' }]);
    view.caret(alpha).click();
    await settle();
    await release(held, 1);
    server.items.set(A, [{ title: 'Stale', link: 'https://a.example/0' }]);
    await release(held, 0);
    expect(view.items(alpha)).toEqual(['New. Link']);
    expect(view.caret(alpha).getAttribute('aria-expanded')).toBe('true');
  });

  it('ignores a failure of a superseded request', async () => {
    const { alpha, held } = await openAlphaHeld();
    view.caret(alpha).click();
    view.caret(alpha).click();
    await settle();
    server.failure = { status: 500, body: {} };
    await release(held, 0);
    expect(alpha.querySelector('[role="alert"]')).toBeNull();
    server.failure = null;
    await release(held, 1);
    expect(view.items(alpha)).toEqual(['Old. Link']);
  });

  it('leaves an open feed open when a click lands among its items', async () => {
    const root = await mount();
    const alpha = view.row(root, 'Alpha');
    view.caret(alpha).click();
    await settle();
    alpha.querySelector<HTMLElement>('.spTextPreview')!.click();
    expect(view.caret(alpha).getAttribute('aria-expanded')).toBe('true');
  });
});

describe('an element written into the page as markup', () => {
  it('starts once, so one click opens a feed', async () => {
    // A browser upgrades markup that predates the module with one attribute
    // callback per attribute, on the connected element, before connectedCallback.
    // happy-dom skips those callbacks, so this subclass makes them.
    class Upgrading extends RiverBlogroll {
      override connectedCallback() {
        for (const name of this.getAttributeNames()) {
          this.attributeChangedCallback(name, null, this.getAttribute(name));
        }
        super.connectedCallback();
      }
    }
    if (!customElements.get('river-upgrading')) {
      customElements.define('river-upgrading', Upgrading);
    }
    const holder = document.createElement('div');
    holder.innerHTML = `<river-upgrading opml="${OPML}" server="${SERVER}" socket="${SOCKET}"></river-upgrading>`;
    document.body.append(holder);
    await settle();
    expect(server.requests).toHaveLength(1);
    expect(FakeSocket.opened).toHaveLength(1);
    const alpha = view.row(holder, 'Alpha');
    view.caret(alpha).click();
    expect(view.caret(alpha).getAttribute('aria-expanded')).toBe('true');
  });
});

describe('changing an attribute on the page', () => {
  it('starts over with the new list', async () => {
    const root = await mount();
    const firstSocket = FakeSocket.latest();
    server.feedlist = [{ feedUrl: A, title: 'Only', whenUpdated: minutesAgo(1) }];
    root.setAttribute('opml', 'https://lists.example/other.opml');
    await settle();
    expect(view.titles(root)).toEqual(['Only']);
    expect(server.requests.at(-1)?.searchParams.get('url')).toBe(
      'https://lists.example/other.opml',
    );
    expect(firstSocket.closed).toBe(true);
  });

  it('does nothing when the value stays the same', async () => {
    const root = await mount();
    root.setAttribute('opml', OPML);
    await settle();
    expect(server.requests).toHaveLength(1);
    expect(FakeSocket.latest().closed).toBe(false);
  });
});
