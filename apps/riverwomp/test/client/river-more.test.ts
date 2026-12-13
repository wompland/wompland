// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  FakeResizeObserver,
  FakeRiverServer,
  installFakes,
  minutesAgo,
  mount,
  removeFakes,
  size,
} from './river-harness.ts';

const A = 'https://www.a.example/feed.xml';

let server: FakeRiverServer;

const items = (count: number) =>
  Array.from({ length: count }, (_, n) => ({
    id: n + 1,
    whenUpdated: minutesAgo(n),
    body: `<div class="divSingularItem">Item ${n + 1}</div>`,
  }));

beforeEach(() => {
  server = installFakes();
  server.view = {
    feeds: { [A]: { title: 'Alpha' } },
    sections: [{ feedUrl: A, items: items(5) }],
  };
});
afterEach(removeFakes);

describe('a section', () => {
  it('shows every item of a long run from one feed, in order', async () => {
    const root = await mount();
    const shown = [...root.querySelectorAll('.divRiverItem')];
    expect(shown.map((item) => item.getAttribute('data-id'))).toEqual(['1', '2', '3', '4', '5']);
    expect(shown.map((item) => item.querySelector('.divRiverItemBody')!.textContent)).toEqual([
      'Item 1',
      'Item 2',
      'Item 3',
      'Item 4',
      'Item 5',
    ]);
  });
});

describe('the Show more button', () => {
  it('stays hidden until layout shows its body overflows', async () => {
    const root = await mount();
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('.river-more')];
    expect(buttons).toHaveLength(5);
    expect(buttons.every((button) => button.hidden)).toBe(true);
  });

  it('is a real button, so Enter and Space work it as they do any button', async () => {
    const root = await mount();
    const body = root.querySelector('.divRiverItemBody')!;
    size(body, { scrollHeight: 600, clientHeight: 224 });
    FakeResizeObserver.layOut();
    const more = body.parentElement!.querySelector<HTMLButtonElement>('.river-more')!;
    expect(more).toBeInstanceOf(HTMLButtonElement);
    expect(more.type).toBe('button');
    expect(more.disabled).toBe(false);
    more.focus();
    expect(document.activeElement).toBe(more);
    // A browser turns Enter, and Space, on a focused button into this click.
    more.click();
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(more);
    more.click();
    expect(more.getAttribute('aria-expanded')).toBe('false');
  });
});
