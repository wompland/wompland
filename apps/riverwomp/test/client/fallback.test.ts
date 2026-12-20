// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import * as blogroll from './harness.ts';
import * as river from './river-harness.ts';

const LIST = '<ul><li><a href="https://example.org/">Example blog</a></li></ul>';
const REFUSED = { status: 403, body: { message: 'Not served here.' } };

const elements = [
  { tag: 'river-blogroll', harness: blogroll, widget: '.divBlogroll' },
  { tag: 'river-river', harness: river, widget: '.river-status' },
];

describe.each(elements)('content inside <$tag>', ({ tag, harness, widget }) => {
  let server: blogroll.FakeServer | river.FakeRiverServer;
  let warn: MockInstance<typeof console.warn>;

  beforeEach(() => {
    server = harness.installFakes();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    harness.removeFakes();
    warn.mockRestore();
  });

  async function mount(content: string, opml = harness.OPML): Promise<HTMLElement> {
    const element = document.createElement(tag);
    element.setAttribute('server', harness.SERVER);
    if (opml) element.setAttribute('opml', opml);
    element.innerHTML = content;
    document.body.append(element);
    await harness.settle();
    return element;
  }

  it('stays in place, so a focused link keeps focus, while the widget loads', async () => {
    server.fetch.mockImplementationOnce(() => new Promise(() => {}));
    const taken: Node[] = [];
    const observer = new MutationObserver((changes) => {
      for (const change of changes) taken.push(...change.removedNodes);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const root = await mount(LIST);
    for (const change of observer.takeRecords()) taken.push(...change.removedNodes);
    observer.disconnect();
    expect(root.innerHTML).toBe(LIST);
    expect(taken).toEqual([]);
  });

  it('gives way to the widget once it has loaded', async () => {
    const root = await mount(LIST);
    expect(root.querySelector(widget)).not.toBeNull();
    expect(root.querySelector('ul')).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('stays when the load fails, and the console says why', async () => {
    server.failure = REFUSED;
    const root = await mount(LIST);
    expect(root.innerHTML).toBe(LIST);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Could not load .* Not served here\./));
  });

  it('stays when an attribute is unusable, and the console says why', async () => {
    const root = await mount(LIST, '');
    expect(root.innerHTML).toBe(LIST);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no opml attribute'));
  });

  it('is marked as failed only until the next load starts', async () => {
    server.failure = REFUSED;
    const root = await mount(LIST);
    expect(root.classList.contains('river-failed')).toBe(true);
    server.failure = null;
    root.setAttribute('opml', 'https://lists.example/other.opml');
    expect(root.classList.contains('river-failed')).toBe(false);
    await harness.settle();
    expect(root.querySelector(widget)).not.toBeNull();
    expect(root.classList.contains('river-failed')).toBe(false);
  });

  it('may be plain text', async () => {
    server.failure = REFUSED;
    const root = await mount('My blogroll');
    expect(root.innerHTML).toBe('My blogroll');
  });

  it('does not count when it is only whitespace or a comment', async () => {
    server.failure = REFUSED;
    const root = await mount('\n  <!-- blogroll -->\n');
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Not served here.');
  });

  it('comes back when a changed opml fails to load', async () => {
    const root = await mount(LIST);
    server.failure = REFUSED;
    root.setAttribute('opml', 'https://lists.example/other.opml');
    await harness.settle();
    expect(root.innerHTML).toBe(LIST);
  });

  it('is still the page’s own after the element is removed and added back', async () => {
    const root = await mount(LIST);
    root.remove();
    server.failure = REFUSED;
    document.body.append(root);
    await harness.settle();
    expect(root.innerHTML).toBe(LIST);
  });

  it('is never the widget of an element that began empty', async () => {
    const root = await mount('');
    root.remove();
    server.failure = REFUSED;
    document.body.append(root);
    await harness.settle();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Not served here.');
    expect(root.children).toHaveLength(1);
  });
});

describe('arrow keys over a blogroll’s fallback content', () => {
  beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => {
    blogroll.removeFakes();
    vi.restoreAllMocks();
  });

  it('scroll the page, even after an earlier list had loaded', async () => {
    const server = blogroll.installFakes();
    server.feedlist = [{ feedUrl: 'https://a.example/feed.xml', title: 'Alpha' }];
    const root = document.createElement('river-blogroll');
    root.setAttribute('opml', blogroll.OPML);
    root.innerHTML = LIST;
    document.body.append(root);
    await blogroll.settle();
    server.failure = REFUSED;
    root.setAttribute('opml', 'https://lists.example/other.opml');
    await blogroll.settle();
    const key = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    root.querySelector('a')!.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(false);
  });
});
