// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FakeResizeObserver,
  FakeRiverServer,
  installFakes,
  minutesAgo,
  mount,
  OPML,
  removeFakes,
  SERVER,
  settle,
  size,
} from './river-harness.ts';

const A = 'https://www.a.example/feed.xml';
const B = 'https://feeds.b.example/rss';

const TITLED =
  '<div class="divTitledItem"><div class="divTitle"><a href="https://a.example/1" target="_blank">One</a></div>' +
  '<div class="divTitledItemBody"><p>Body <a href="https://x.example/">link</a></p></div></div>';

let server: FakeRiverServer;

function river(sections: unknown[], feeds: Record<string, unknown> = {}) {
  server.view = { feeds, sections };
}

const item = (extra: Record<string, unknown> = {}) => ({
  id: 7,
  pubDate: minutesAgo(5),
  link: 'https://a.example/1',
  body: TITLED,
  ...extra,
});

beforeEach(() => {
  server = installFakes();
  river(
    [
      {
        feedUrl: A,
        items: [item(), item({ id: 8, body: '<div class="divSingularItem">Two</div>' })],
      },
      { feedUrl: B, items: [item({ id: 9 })] },
    ],
    {
      [A]: {
        title: 'Alpha &amp; Co',
        link: 'https://a.example/',
        description: 'About <b>Alpha</b>',
        pubDate: new Date(2026, 10, 13, 9, 5).toISOString(),
      },
      [B]: { title: 'Bravo', pubDate: new Date(2026, 10, 1, 15, 30).toISOString() },
    },
  );
});
afterEach(removeFakes);

describe('loading', () => {
  it('asks /api/river once for the list', async () => {
    await mount();
    expect(server.requests.map((url) => url.href)).toEqual([
      `https://river.example/api/river?url=${encodeURIComponent(OPML)}`,
    ]);
  });

  it('asks for one folder when it has one, and starts over when that changes', async () => {
    const root = await mount({ folder: 'R&D' });
    root.setAttribute('folder', 'Tech');
    await settle();
    root.removeAttribute('folder');
    await settle();
    expect(server.requests.map((url) => url.searchParams.get('folder'))).toEqual([
      'R&D',
      'Tech',
      null,
    ]);
  });

  it('says that a folder has no posts, rather than the river', async () => {
    river([]);
    const root = await mount({ folder: 'Quiet' });
    expect(root.textContent).toBe('There are no posts in this folder yet.');
  });

  it('says it is loading until the river arrives', async () => {
    server.fetch.mockImplementationOnce(() => new Promise(() => {}));
    const root = await mount();
    expect(root.querySelector('[role="status"]')?.textContent).toBe('Loading the river…');
  });

  it('shows the server’s reason when the river cannot load', async () => {
    server.failure = { status: 403, body: { message: 'Not served here.' } };
    const root = await mount();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      'Could not load the river. Not served here.',
    );
    expect(root.querySelector('.divRiverDisplay')).toBeNull();
  });

  it('says so when the river is empty', async () => {
    river([]);
    const root = await mount();
    expect(root.querySelector('[role="status"]')?.textContent).toMatch(/nothing/);
  });

  it('explains a missing opml attribute instead of fetching nothing', async () => {
    const element = document.createElement('river-river');
    document.body.append(element);
    await settle();
    expect(element.querySelector('[role="alert"]')?.textContent).toMatch(/opml attribute/);
    expect(server.fetch).not.toHaveBeenCalled();
  });
});

describe('the layout', () => {
  it('nests sections, headers and items with FeedLand’s class names', async () => {
    const root = await mount();
    expect(root.classList.contains('divRiverContainer')).toBe(true);
    const display = root.querySelector(':scope > .divRiverDisplay')!;
    const sections = display.querySelectorAll(':scope > .divRiverSection');
    expect([...sections].map((section) => section.getAttribute('data-feedurl'))).toEqual([A, B]);
    const first = sections[0]!;
    expect(first.querySelector(':scope > .divSectionHeader > .spFeedPubDate')).not.toBeNull();
    const items = first.querySelectorAll(':scope > .divRiverItem');
    expect([...items].map((each) => each.getAttribute('data-id'))).toEqual(['7', '8']);
    const parts = [...items[0]!.children].map((child) => child.className);
    expect(parts).toEqual(['divRiverItemBody', 'river-more', 'divRiverItemFooter']);
  });

  it('heads a section with the feed’s pubDate, favicon and linked title', async () => {
    const root = await mount();
    const [a, b] = root.querySelectorAll('.divSectionHeader');
    expect(a!.querySelector('.spFeedPubDate')?.textContent).toBe('Today, 9:05 AM');
    expect(a!.querySelector('.spFeedPubDate')?.getAttribute('title')).toMatch(/pubDate/);
    expect(b!.querySelector('.spFeedPubDate')?.textContent).toBe('11/1/2026, 3:30 PM');
    const title = a!.querySelector('.spFeedTitle')!;
    expect(title.getAttribute('title')).toBe('About Alpha');
    const link = title.querySelector('.spHtmlLink a')!;
    expect(link.textContent).toBe('Alpha & Co');
    expect(link.getAttribute('href')).toBe('https://a.example/');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener');
    expect(b!.querySelector('.spHtmlLink')?.textContent).toBe('Bravo');
    expect(b!.querySelector('.spHtmlLink a')).toBeNull();
  });

  it('asks its own server for each favicon without a referrer, lazily', async () => {
    const root = await mount();
    const icons = [...root.querySelectorAll<HTMLImageElement>('.spFavicon > img.imgFavIcon')];
    expect(icons.map((icon) => icon.getAttribute('src'))).toEqual([
      `${SERVER}api/icon?url=${encodeURIComponent(A)}`,
      `${SERVER}api/icon?url=${encodeURIComponent(B)}`,
    ]);
    expect(icons[0]!.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(icons[0]!.getAttribute('loading')).toBe('lazy');
    expect(icons[0]!.getAttribute('alt')).toBe('');
  });

  it('cuts a long feed title at 50 characters, and names an untitled feed by its domain', async () => {
    river(
      [
        { feedUrl: A, items: [item()] },
        { feedUrl: B, items: [item({ id: 2 })] },
      ],
      {
        [A]: { title: 'x'.repeat(60) },
      },
    );
    const root = await mount();
    const titles = [...root.querySelectorAll('.spHtmlLink')].map((span) => span.textContent);
    expect(titles).toEqual([`${'x'.repeat(50)}...`, 'b.example']);
  });

  it('dates a section by its newest post when the feed has no date', async () => {
    river([
      { feedUrl: A, items: [item({ pubDate: '2020-05-18T12:00:00.000Z' }), item({ id: 2 })] },
      { feedUrl: B, items: [item({ id: 3, pubDate: undefined })] },
    ]);
    const root = await mount();
    const dates = [...root.querySelectorAll('.spFeedPubDate')].map((span) => span.textContent);
    expect(dates[0]).toContain('2020');
    expect(dates[1]).toBe('[\u00a0no date\u00a0]');
  });

  it('puts the server’s body in as markup, adding only text directions', async () => {
    const root = await mount();
    const { innerHTML } = root.querySelector('.divRiverItemBody')!;
    expect(innerHTML.replaceAll(' dir="auto"', '')).toBe(TITLED);
  });

  it('lets a feed’s title, and a post’s title and text, each follow its own direction', async () => {
    const root = await mount();
    const [titled, untitled] = root.querySelectorAll('.divRiverItemBody');
    for (const part of [
      root.querySelector('.spFeedTitle .spHtmlLink'),
      titled?.querySelector('.divTitle'),
      titled?.querySelector('.divTitledItemBody'),
      untitled,
    ])
      expect(part?.getAttribute('dir')).toBe('auto');
  });

  it('links the footer time to the item, with a label that says what it is', async () => {
    const root = await mount();
    const permalink = root.querySelector('.divRiverItemFooter > .spRiverItemPermalink')!;
    expect(permalink.getAttribute('title')).toBe('Links to item, on web');
    const link = permalink.querySelector('a')!;
    expect(link.textContent).toBe('5 minutes');
    expect(link.getAttribute('aria-label')).toBe('Posted 5 minutes ago');
    expect(link.getAttribute('href')).toBe('https://a.example/1');
    expect(link.getAttribute('rel')).toBe('noopener');
  });

  it('shows an image enclosure under the body, plays audio, and links any other', async () => {
    river([
      {
        feedUrl: A,
        items: [
          item({ enclosure: { url: 'https://a.example/p.jpg', type: 'image/jpeg' } }),
          item({
            id: 2,
            enclosure: { url: 'https://a.example/a.mp3', type: 'audio/mpeg' },
          }),
          item({ id: 3, enclosure: { url: 'https://a.example/x' } }),
        ],
      },
    ]);
    const root = await mount();
    const [image, audio, untyped] = root.querySelectorAll('.divRiverItem');
    const frame = image!.querySelector(
      '.divRiverItemBody > .divRiverItemImageEnclosure > .divInlineImage > img',
    );
    expect(frame?.getAttribute('src')).toBe('https://a.example/p.jpg');
    expect(image!.querySelector('.spEnclosureButton')).toBeNull();
    const button = audio!.querySelector('.divRiverItemFooter > .spEnclosureButton a')!;
    expect(button.getAttribute('href')).toBe('https://a.example/a.mp3');
    expect(button.getAttribute('aria-label')).toMatch(/enclosure/);
    expect(audio!.querySelector('.divRiverItemImageEnclosure')).toBeNull();
    const player = audio!.querySelector('audio.river-audio')!;
    expect(player.getAttribute('src')).toBe('https://a.example/a.mp3');
    expect(player.hasAttribute('controls')).toBe(true);
    expect(player.getAttribute('preload')).toBe('none');
    expect(image!.querySelector('audio')).toBeNull();
    expect(untyped!.querySelector('audio')).toBeNull();
    expect(untyped!.querySelector('.spEnclosureButton a')?.getAttribute('href')).toBe(
      'https://a.example/x',
    );
  });
});

describe('hostile fields', () => {
  it('shows titles and descriptions as text and drops links that are not http(s)', async () => {
    river(
      [
        {
          feedUrl: A,
          items: [
            item({
              link: 'javascript:alert(1)',
              enclosure: { url: 'javascript:alert(2)', type: 'audio/mpeg' },
            }),
            item({
              id: 2,
              enclosure: { url: 'data:image/png;base64,AA', type: 'image/png' },
            }),
          ],
        },
      ],
      {
        [A]: {
          title: '<img src=x onerror=alert(1)>Evil',
          link: 'javascript:alert(3)',
          description: '"><script>alert(4)</script>',
        },
      },
    );
    const root = await mount();
    expect(root.querySelector('.spFeedTitle img:not(.imgFavIcon), script')).toBeNull();
    expect(root.querySelector('.spHtmlLink')?.textContent).toBe('Evil');
    expect(root.querySelector('.spHtmlLink a')).toBeNull();
    expect(root.querySelector('.spFeedTitle')?.getAttribute('title')).toBe('">alert(4)');
    const [first, second] = root.querySelectorAll('.divRiverItem');
    expect(first!.querySelector('.spRiverItemPermalink a')).toBeNull();
    expect(first!.querySelector('.spRiverItemPermalink')?.textContent).toBe('5 minutes');
    expect(first!.querySelector('.spEnclosureButton')).toBeNull();
    expect(second!.querySelector('.divRiverItemImageEnclosure')).toBeNull();
    expect(root.innerHTML).not.toMatch(/javascript:|data:image/);
  });

  it('leaves out items without a body string and sections without a feed URL', async () => {
    river([
      {
        feedUrl: A,
        items: [item({ body: { html: '<b>x</b>' } }), item({ id: 2 }), 'junk'],
      },
      { items: [item()] },
      'junk',
    ]);
    const root = await mount();
    expect(root.querySelectorAll('.divRiverSection')).toHaveLength(1);
    expect(root.querySelectorAll('.divRiverItem')).toHaveLength(1);
  });
});

describe('the height cap', () => {
  async function clippedRiver() {
    const root = await mount();
    const body = root.querySelector('.divRiverItemBody')!;
    size(body, { scrollHeight: 600, clientHeight: 224 });
    FakeResizeObserver.layOut();
    const more = body.parentElement!.querySelector<HTMLButtonElement>('.river-more')!;
    return { root, body, more };
  }

  it('marks a body that overflows and shows its button, and no other', async () => {
    const { root, body, more } = await clippedRiver();
    expect(body.classList.contains('river-item--clipped')).toBe(true);
    expect(more.hidden).toBe(false);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    const others = [...root.querySelectorAll<HTMLButtonElement>('.river-more')].slice(1);
    expect(others.every((button) => button.hidden)).toBe(true);
    expect(root.querySelectorAll('.river-item--clipped')).toHaveLength(1);
  });

  it('opens and closes from its button, which says which it will do', async () => {
    const { body, more } = await clippedRiver();
    more.click();
    expect(body.classList.contains('river-item--expanded')).toBe(true);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(more.textContent).toBe('Show less');
    more.click();
    expect(body.classList.contains('river-item--expanded')).toBe(false);
    expect(more.textContent).toBe('Show more');
  });

  it('opens on a click in the body, but not on a link or after selecting text', async () => {
    const { body } = await clippedRiver();
    body.querySelector<HTMLElement>('.divTitledItemBody a')!.click();
    expect(body.classList.contains('river-item--expanded')).toBe(false);
    vi.spyOn(window, 'getSelection').mockReturnValueOnce({
      toString: () => 'some words',
    } as Selection);
    body.querySelector<HTMLElement>('p')!.click();
    expect(body.classList.contains('river-item--expanded')).toBe(false);
    body.querySelector<HTMLElement>('p')!.click();
    expect(body.classList.contains('river-item--expanded')).toBe(true);
  });

  it('leaves a body that fits alone when clicked', async () => {
    const root = await mount();
    const body = root.querySelector('.divRiverItemBody')!;
    size(body, { scrollHeight: 100, clientHeight: 100 });
    FakeResizeObserver.layOut();
    body.querySelector<HTMLElement>('p')!.click();
    expect(body.className).toBe('divRiverItemBody');
  });

  it('measures again when a picture loads, and hides one that fails', async () => {
    river([
      {
        feedUrl: A,
        items: [item({ body: '<p><img src="https://x.example/p.png"></p>' })],
      },
    ]);
    const root = await mount();
    const body = root.querySelector('.divRiverItemBody')!;
    const picture = body.querySelector('img')!;
    size(body, { scrollHeight: 600, clientHeight: 224 });
    picture.dispatchEvent(new Event('load'));
    expect(body.classList.contains('river-item--clipped')).toBe(true);
    size(body, { scrollHeight: 100, clientHeight: 100 });
    picture.dispatchEvent(new Event('error'));
    expect(picture.classList.contains('river-img--broken')).toBe(true);
    expect(body.classList.contains('river-item--clipped')).toBe(false);
  });

  it('shows a neutral icon for a feed the server has no icon for', async () => {
    const root = await mount();
    root.querySelector('.imgFavIcon')!.dispatchEvent(new Event('error'));
    const [first, second] = root.querySelectorAll('.spFavicon');
    expect(first!.querySelector('img')).toBeNull();
    expect(first!.querySelector('svg.imgFavIcon.river-icon--none')).not.toBeNull();
    expect(second!.querySelector('img')).not.toBeNull();
  });
});

describe('the clock', () => {
  it('moves each time on every minute, touching only the text that changed', async () => {
    river([
      {
        feedUrl: A,
        items: [item({ pubDate: minutesAgo(0.5) }), item({ id: 2, pubDate: minutesAgo(60 * 30) })],
      },
    ]);
    const root = await mount();
    const [fresh, old] = root.querySelectorAll('.spRiverItemPermalink a');
    expect(fresh!.textContent).toBe('now');
    expect(old!.textContent).toBe('Yesterday at 6:00 AM');
    const oldText = old!.firstChild;
    vi.advanceTimersByTime(60_000);
    expect(fresh!.textContent).toBe('1 minute');
    expect(fresh!.getAttribute('aria-label')).toBe('Posted 1 minute ago');
    expect(old!.firstChild).toBe(oldText);
  });
});

describe('lifecycle', () => {
  it('stops its request when it leaves the page', async () => {
    let signal: AbortSignal | undefined;
    server.fetch.mockImplementationOnce((_url, init) => {
      signal = init?.signal ?? undefined;
      return new Promise(() => {});
    });
    const root = await mount();
    root.remove();
    expect(signal?.aborted).toBe(true);
  });

  it('stops its clock and its observer when it leaves the page', async () => {
    const root = await mount();
    expect(vi.getTimerCount()).toBe(1);
    root.remove();
    expect(vi.getTimerCount()).toBe(0);
    expect(FakeResizeObserver.all.every((observer) => observer.disconnected)).toBe(true);
  });

  it('ignores a load that was cut off when its opml was removed', async () => {
    let release = () => {};
    server.fetch.mockImplementationOnce(async (_url, init) => ({
      ok: true,
      status: 200,
      json: () =>
        new Promise((_resolve, reject) => {
          release = () => reject(new DOMException('aborted', 'AbortError'));
          init?.signal?.addEventListener('abort', release);
        }),
    }));
    const root = await mount();
    root.removeAttribute('opml');
    await settle();
    expect(root.textContent).toContain('no opml attribute');
  });

  it('starts over for a new opml, and once only', async () => {
    const root = await mount();
    root.setAttribute('opml', 'https://lists.example/other.opml');
    await settle();
    expect(server.requests.map((url) => url.searchParams.get('url'))).toEqual([
      OPML,
      'https://lists.example/other.opml',
    ]);
    expect(server.signals[0]!.aborted).toBe(true);
    expect(root.querySelectorAll('.divRiverDisplay')).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1);
  });
});
