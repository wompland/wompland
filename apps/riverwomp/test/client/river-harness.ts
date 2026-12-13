import { vi } from 'vitest';

import '../../public/client/river-river.js';

export const OPML = 'https://lists.example/river.opml';
export const SERVER = 'https://river.example/';
/** Friday, 13 November 2026, noon, in the reader's own zone. */
export const NOW = new Date(2026, 10, 13, 12, 0, 0);

export const minutesAgo = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();

/** A River server answering `/api/river`, and every request it got. */
export class FakeRiverServer {
  view: unknown = { feeds: {}, sections: [] };
  failure: { status: number; body: unknown } | null = null;
  requests: URL[] = [];
  signals: AbortSignal[] = [];

  fetch = vi.fn(async (input: URL | string, init?: RequestInit) => {
    const url = new URL(input);
    this.requests.push(url);
    if (init?.signal) this.signals.push(init.signal);
    const { status, body } = this.failure ?? { status: 200, body: this.view };
    return { ok: status < 400, status, json: async () => body };
  });
}

/** Stands in for the browser's ResizeObserver; the test says when layout happens. */
export class FakeResizeObserver {
  static all: FakeResizeObserver[] = [];
  observed: Element[] = [];
  disconnected = false;

  constructor(private readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.all.push(this);
  }

  observe(target: Element) {
    this.observed.push(target);
  }

  disconnect() {
    this.disconnected = true;
  }

  /** Lays every observed body out, as the browser does after the first render. */
  static layOut() {
    for (const observer of FakeResizeObserver.all) {
      const entries = observer.observed.map((target) => ({ target }));
      observer.callback(entries as ResizeObserverEntry[], observer as never);
    }
  }
}

export function installFakes(): FakeRiverServer {
  const server = new FakeRiverServer();
  FakeResizeObserver.all = [];
  vi.useFakeTimers({
    now: NOW,
    toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  });
  vi.stubGlobal('fetch', server.fetch);
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  return server;
}

export function removeFakes() {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
}

export async function settle() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

export async function mount(attrs: Record<string, string> = {}): Promise<HTMLElement> {
  const element = document.createElement('river-river');
  for (const [name, value] of Object.entries({ opml: OPML, server: SERVER, ...attrs }))
    element.setAttribute(name, value);
  document.body.append(element);
  await settle();
  return element;
}

/** Gives a body the sizes a browser would measure. */
export function size(body: Element, sizes: { scrollHeight: number; clientHeight: number }) {
  for (const [name, value] of Object.entries(sizes))
    Object.defineProperty(body, name, { value, configurable: true });
}
