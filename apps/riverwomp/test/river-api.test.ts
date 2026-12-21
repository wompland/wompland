import { describe, expect, it } from 'vitest';

import type { RiverRow } from '../src/db/river-rows.ts';
import { RIVER_BODY_BYTES, riverView, type RiverView } from '../src/http/river.ts';
import { MAX_BODY_LENGTH, renderItem } from '../src/render/item-body.ts';
import type { ParsedItem } from '../src/types.ts';
import { A, B, BUSY, LIST, OTHER, ago, q, setup } from './support/http-app.ts';
import { scriptVectors } from './support/source-feed.ts';

const RIVER = `/api/river?url=${q(LIST)}`;

function withItems(feedUrl: string, items: ParsedItem[]) {
  const app = setup();
  app.deps.store.feeds.recordFetched(
    feedUrl,
    { title: 'Feed A', link: 'https://a.example/', description: 'About A', items },
    { now: ago(0), nextCheckAt: ago(0), oldestAllowed: ago(24 * 30) },
  );
  return app;
}

async function river(app = setup()): Promise<RiverView> {
  const res = await app.app.request(RIVER);
  expect(res.status).toBe(200);
  return (await res.json()) as RiverView;
}

/** The one item the test stored, newest in the river. */
async function newest(item: Omit<ParsedItem, 'pubDate'>) {
  const view = await river(withItems(A, [{ ...item, pubDate: ago(0.5) }]));
  return view.sections[0]!.items[0]!;
}

describe('GET /api/river', () => {
  it('sections the river newest first, however old, and describes each heading feed once', async () => {
    const view = await river(withItems(A, [{ guid: 'a9', title: 'A9', pubDate: ago(4) }]));
    expect(view.sections.map((section) => section.feedUrl)).toEqual([A, B, A, BUSY, A, BUSY]);
    expect(Object.keys(view.feeds).sort()).toEqual([A, B, BUSY]);
    expect(view.feeds[A]).toEqual({
      title: 'Feed A',
      link: 'https://a.example/',
      description: 'About A',
    });
    expect(view.feeds[B]).toEqual({ title: `${B} title` });
  });

  it('sends each item lean: its id, time, link, body and enclosure, no source fields', async () => {
    const enclosure = { url: 'https://a.example/a.mp3', type: 'audio/mpeg', length: 9 };
    const stored = new Date().toISOString();
    const item = await newest({
      guid: 'g',
      title: 'Hi',
      link: 'https://a.example/hi',
      description: 'There',
      markdowntext: '*There*',
      enclosure,
    });
    expect(Object.keys(item).sort()).toEqual(['body', 'enclosure', 'id', 'link', 'whenUpdated']);
    expect(item.enclosure).toEqual({ url: enclosure.url, type: enclosure.type });
    expect(item.whenUpdated >= stored && item.whenUpdated <= new Date().toISOString()).toBe(true);
  });

  it('answers 400 without a url, and 403 for a list it does not serve', async () => {
    const { app } = setup();
    const missing = await app.request('/api/river');
    expect(missing.status).toBe(400);
    const refused = await app.request(`/api/river?url=${q(OTHER + 'x')}`);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({
      message: 'This server does not serve that OPML list.',
    });
    expect(refused.headers.get('cache-control')).toBe('no-store');
  });

  it('allows any origin, caches briefly and revalidates by ETag', async () => {
    const { app } = setup();
    const headers = { Origin: 'https://iheartrss.example' };
    const first = await app.request(RIVER, { headers });
    expect(first.headers.get('access-control-allow-origin')).toBe('*');
    expect(first.headers.get('cache-control')).toBe('public, max-age=60');
    const tag = first.headers.get('etag')!;
    const again = await app.request(RIVER, {
      headers: { ...headers, 'If-None-Match': tag },
    });
    expect(again.status).toBe(304);
    expect(again.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('leaves the FeedLand river as it was', async () => {
    const { app } = setup();
    const res = await app.request(`/getriverfromopml?url=${q(LIST)}`);
    const body = (await res.json()) as { feeds: { items: object[] }[] };
    expect(body.feeds[0]!.items[0]).not.toHaveProperty('body');
    expect(body.feeds[0]!.items[0]).toHaveProperty('guid');
  });
});

describe('an item body', () => {
  it('is the body River rendered when it stored the item', async () => {
    const item = {
      guid: 'g',
      title: 'Hi &amp; bye',
      link: 'https://a.example/1',
      description: '<p>One. Two.</p>',
    };
    expect((await newest(item)).body).toBe(renderItem(item).body);
  });

  it('is rendered from an item’s outline, and from its markdown when it has no outline', async () => {
    const markdowntext = 'Some *markdown*';
    const outline = { text: 'Top', subs: [{ text: 'A <b>bold</b> line' }] };
    const outlined = await newest({ guid: 'g', title: 'T', markdowntext, outline });
    expect(outlined.body).toContain('<li>A <b>bold</b> line</li>');
    const marked = await newest({ guid: 'g', title: 'T', markdowntext });
    expect(marked.body).toContain(
      '<div class="divMarkdownGeneratedText"><p>Some <em>markdown</em></p>',
    );
  });
});

/** A titled post whose body is just under the cap River stores. */
const bigPost = (n: number): ParsedItem => ({
  guid: `g${n}`,
  title: `Post ${n}`,
  pubDate: ago(1 + n / 1_000),
  description: 'x'.repeat(MAX_BODY_LENGTH - 200),
});

describe('an item past the room a river has for bodies', () => {
  /** The body sent for `item`, the oldest in a river whose newer bodies fill it. */
  async function crowdedOut(item: Omit<ParsedItem, 'pubDate'>) {
    const newer = Array.from({ length: 40 }, (_, n) => bigPost(n));
    const oldest = { ...item, link: 'https://a.example/oldest', pubDate: ago(2) };
    const view = await river(withItems(A, [...newer, oldest]));
    const sent = view.sections.flatMap((section) => section.items);
    return sent.find(({ link }) => link === oldest.link)!.body;
  }

  it('shows its title alone', async () => {
    const body = await crowdedOut({
      guid: 'g',
      title: 'Hi &amp; <b>bye</b>',
      description: 'D',
    });
    expect(body).toBe('<div class="divTitledItem"><div class="divTitle">Hi &amp; bye</div></div>');
  });

  it('shows the start of a titleless description, with no markup left in it', async () => {
    const description = `<p>Hi <a href="https://x.example/">there</a> &lt;3</p>${'x'.repeat(5_000)}`;
    const body = await crowdedOut({ guid: 'g', description });
    expect(body).toMatch(/^<div class="divSingularItem">Hi there &lt;3x+<\/div>$/);
    expect(scriptVectors(body)).toEqual([]);
    expect(body.length).toBeLessThan(1_100);
  });

  it('cannot open a tag from a cut one', async () => {
    const description = `${'x'.repeat(995)}<img src=x onerror=alert(1)>`;
    const body = await crowdedOut({ guid: 'g', description });
    expect(body).toBe(`<div class="divSingularItem">${'x'.repeat(995)}&#60;img </div>`);
  });
});

describe('a river of bodies at the stored cap', () => {
  it('sends bodies newest first while they fit, and the rest as stand-ins', async () => {
    const items = Array.from({ length: 300 }, (_, n) => bigPost(n));
    const big = (n: number) => renderItem(items[n]!).body;
    const res = await withItems(A, items).app.request(RIVER);
    const text = await res.text();
    expect(text.length).toBeLessThan(RIVER_BODY_BYTES + 100_000);
    const ours = (JSON.parse(text) as RiverView).sections
      .flatMap((section) => section.items.map((item) => item.body))
      .filter((body) => body.includes('>Post '));
    const fit = Math.floor(RIVER_BODY_BYTES / Buffer.byteLength(JSON.stringify(big(0))));
    expect(fit).toBeLessThan(40);
    expect(ours.slice(0, fit)).toEqual(Array.from({ length: fit }, (_, n) => big(n)));
    expect(ours[fit]).toBe(
      `<div class="divTitledItem"><div class="divTitle">Post ${fit}</div></div>`,
    );
    expect(ours.filter((body) => body.length > 1_000)).toHaveLength(fit);
  });

  it('counts each body as JSON sends it, escapes and all', async () => {
    for (const ch of ['\u0001', '"', '\n', '€']) {
      const description = ch.repeat(MAX_BODY_LENGTH - 100);
      const items = Array.from({ length: 300 }, (_, n) => ({
        guid: `g${n}`,
        title: 'T',
        pubDate: ago(1 + n / 1_000),
        description,
      }));
      const res = await withItems(A, items).app.request(RIVER);
      const bytes = Buffer.byteLength(await res.text());
      expect(bytes).toBeLessThan(RIVER_BODY_BYTES + 100_000);
      expect(bytes).toBeGreaterThan(
        RIVER_BODY_BYTES - Buffer.byteLength(JSON.stringify(renderItem(items[0]!).body)),
      );
    }
  });
});

describe('the room a river has for bodies', () => {
  /** A body that takes exactly `bytes` as JSON. */
  const exactly = (bytes: number) => `${'"'.repeat(1_000)}${'x'.repeat(bytes - 2_002)}`;
  const rows = (bodies: string[]): RiverRow[] =>
    bodies.map((body, n) => ({
      id: n,
      feedUrl: A,
      whenReceived: ago(1),
      whenUpdated: ago(1),
      title: `Post ${n}`,
      preview: '',
      body,
    }));
  const sent = (bodies: string[]) =>
    riverView({ items: rows(bodies), feeds: [] }).sections.flatMap((section) =>
      section.items.map((item) => item.body),
    );
  const standIn = (n: number) =>
    `<div class="divTitledItem"><div class="divTitle">Post ${n}</div></div>`;

  it('takes a body that fills it to the byte', () => {
    const full = exactly(RIVER_BODY_BYTES);
    expect(sent([full, 'tiny'])).toEqual([full, standIn(1)]);
  });

  it('takes no body after the first that does not fit, however small', () => {
    const bodies = [exactly(RIVER_BODY_BYTES - 10), exactly(2_100), 'tiny'];
    expect(sent(bodies).slice(1)).toEqual([standIn(1), standIn(2)]);
  });
});
