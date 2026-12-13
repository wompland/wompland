import { vi } from 'vitest';

import '../../public/client/river-blogroll.js';

export const OPML = 'https://lists.example/blogroll.opml';
export const SERVER = 'https://river.example/';
export const SOCKET = 'wss://river.example/_ws/';
/** Friday, 13 November 2026, noon, in the reader's own zone. */
export const NOW = new Date(2026, 10, 13, 12, 0, 0);

export const minutesAgo = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();

type Json = unknown;

/** A River server: the routes the element calls, and every request it got. */
export class FakeServer {
  feedlist: Json[] = [];
  items = new Map<string, Json[]>();
  /** Set to answer every request with this status and body. */
  failure: { status: number; body: Json } | null = null;
  requests: URL[] = [];
  /** Each request's signal, in order. The fake answers whether or not it aborts. */
  signals: AbortSignal[] = [];
  /** While set, each request waits here until the test calls its release. */
  held: (() => void)[] | null = null;

  fetch = vi.fn(async (input: URL | string, init?: RequestInit) => {
    const url = new URL(input);
    this.requests.push(url);
    if (init?.signal) this.signals.push(init.signal);
    const held = this.held;
    if (held) await new Promise<void>((resolve) => held.push(resolve));
    if (this.failure) return reply(this.failure.status, this.failure.body);
    if (url.pathname === '/getfeedlistfromopml') return reply(200, { feedlist: this.feedlist });
    const items = this.items.get(url.searchParams.get('url') ?? '');
    return items ? reply(200, items) : reply(404, { message: 'Not in the database.' });
  });

  itemRequests(feedUrl: string): URL[] {
    return this.requests.filter(
      (url) => url.pathname === '/getfeeditems' && url.searchParams.get('url') === feedUrl,
    );
  }
}

function reply(status: number, body: Json) {
  return { ok: status < 400, status, json: async () => body };
}

/** Stands in for the browser's WebSocket; the test plays the server's side. */
export class FakeSocket extends EventTarget {
  static opened: FakeSocket[] = [];
  /** Set to make the constructor throw, as a browser does for a `ws:` URL on https. */
  static refuse: Error | null = null;
  /** Every construction, including refused ones. */
  static attempts = 0;
  closed = false;

  constructor(readonly url: string) {
    super();
    FakeSocket.attempts++;
    if (FakeSocket.refuse) throw FakeSocket.refuse;
    FakeSocket.opened.push(this);
  }

  static latest(): FakeSocket {
    const socket = FakeSocket.opened.at(-1);
    if (!socket) throw new Error('no socket was opened');
    return socket;
  }

  close() {
    this.closed = true;
  }

  receive(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }

  open() {
    this.dispatchEvent(new Event('open'));
  }

  drop() {
    this.dispatchEvent(new Event('close'));
  }
}

export function installFakes(): FakeServer {
  const server = new FakeServer();
  FakeSocket.opened = [];
  FakeSocket.refuse = null;
  FakeSocket.attempts = 0;
  vi.useFakeTimers({
    now: NOW,
    toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  });
  vi.stubGlobal('fetch', server.fetch);
  vi.stubGlobal('WebSocket', FakeSocket);
  localStorage.clear();
  return server;
}

export function removeFakes() {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
}

/** Lets pending fetches and their `.json()` settle. */
export async function settle() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

export async function mount(attrs: Record<string, string> = {}): Promise<HTMLElement> {
  const element = document.createElement('river-blogroll');
  const all = { opml: OPML, server: SERVER, socket: SOCKET, ...attrs };
  for (const [name, value] of Object.entries(all)) element.setAttribute(name, value);
  document.body.append(element);
  await settle();
  return element;
}

/** What a reader sees, row by row. */
export const view = {
  titles: (root: Element) => texts(root, '.trBlogrollFeed .spTitleString'),
  times: (root: Element) => texts(root, '.trBlogrollFeed .spWhenUpdated'),
  cursor: (root: Element) =>
    root.querySelector('.trBlogrollCursor .spTitleString')?.textContent ?? null,
  row: (root: Element, title: string): HTMLTableRowElement => {
    const rows = [...root.querySelectorAll<HTMLTableRowElement>('tr.trBlogrollFeed')];
    const row = rows.find((tr) => tr.querySelector('.spTitleString')?.textContent === title);
    if (!row) throw new Error(`no row titled ${title}`);
    return row;
  },
  caret: (row: Element) => row.querySelector<HTMLButtonElement>('.tdBlogrollWedge button')!,
  items: (row: Element) => texts(row, '.liFeedItem'),
  item: (row: Element, index: number) => {
    const item = row.querySelectorAll('.liFeedItem')[index];
    if (!item) throw new Error(`no item ${index}`);
    const link = item.querySelector('.spItemPubdate a');
    return {
      text: item.querySelector('.spTextPreview')?.textContent ?? '',
      link: link && {
        text: link.textContent,
        href: link.getAttribute('href'),
        target: link.getAttribute('target'),
        rel: link.getAttribute('rel'),
      },
    };
  },
  sortButton: (root: Element, label: 'Title' | 'When') =>
    [...root.querySelectorAll<HTMLButtonElement>('.divBlogrollSortLinks button')].find(
      (button) => button.textContent === label,
    )!,
};

function texts(root: Element, selector: string): string[] {
  return [...root.querySelectorAll(selector)].map((node) => node.textContent ?? '');
}

export function press(target: Element, key: string) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
}
