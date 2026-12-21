import { describe, expect, it } from 'vitest';

import { openStore } from '../src/db/store.ts';
import type { RiverView } from '../src/http/river.ts';
import { flattenList } from '../src/parse/includes.ts';
import { parseOpml } from '../src/parse/opml.ts';
import { ago, LIST, q, setup } from './support/http-app.ts';
import { follow } from './support/follow.ts';

const PAGE = '/r/local/list-0/';
const url = (name: string) => `https://${name}.example/feed.xml`;
const feed = (name: string) => `<outline text="${name}" xmlUrl="${url(name)}"/>`;
const folder = (title: string, ...names: string[]) =>
  `<outline text="${title}">${names.map(feed).join('')}</outline>`;

/** An app with one river, whose list has `body`. Each feed's posts are this many hours old. */
async function appWith(body: string, posts: Record<string, number[]> = {}) {
  const store = openStore(':memory:');
  follow(store, [LIST]);
  store.lists.sync([LIST], ago(0));
  const app = setup({ store });
  const read = async (outlines: string) => {
    const opml = parseOpml(
      `<opml><head><title>Blogs</title></head><body>${outlines}</body></opml>`,
    );
    const flat = await flattenList({ url: LIST, opml }, async () => null);
    return store.lists.recordFetched(LIST, { head: opml.head, outlines: flat.outlines }, ago(0));
  };
  await read(body);
  for (const [name, hours] of Object.entries(posts))
    store.feeds.recordFetched(
      url(name),
      { items: hours.map((h, n) => ({ guid: `${n}`, title: `${name}${n}`, pubDate: ago(h) })) },
      { now: ago(0), nextCheckAt: ago(0), oldestAllowed: ago(24 * 30) },
    );
  const get = (path: string) => app.app.request(path);
  const river = (query = '') => get(`/api/river?url=${q(LIST)}${query}`);
  /** The titles of the posts the river shows, newest first. */
  const shown = async (query?: string) => {
    const view = (await (await river(query)).json()) as RiverView;
    return view.sections.flatMap(({ items }) =>
      items.map(({ body }) => /divTitle">([^<]*)/.exec(body)?.[1]),
    );
  };
  return { store, get, read, river, shown };
}

/** Each link in the page's folder menu, and which one is current. */
async function menuOf(res: Response) {
  const [menu] = /<details[\s\S]*<\/details>/.exec(await res.text()) ?? [];
  if (menu === undefined) return undefined;
  const links = [...menu.matchAll(/<a\s([^>]*)>([^<]*)<\/a/g)];
  return {
    button: /<summary[\s\S]*?<span[^>]*>([^<]*)/.exec(menu)?.[1],
    links: links.map(([, attributes = '', text]) => [text, /href="([^"]*)"/.exec(attributes)?.[1]]),
    current: links.find(([, attributes]) => attributes?.includes('aria-current="page"'))?.[2],
  };
}

const LOUD = Array.from({ length: 200 }, (_, n) => 1 + n / 1_000);

describe('GET /api/river with a folder', () => {
  it('shows a quiet folder’s posts that the whole river has no room for', async () => {
    const { shown } = await appWith(folder('Loud', 'x', 'y') + folder('Quiet', 'z'), {
      x: LOUD,
      y: LOUD,
      z: [500, 600],
    });
    const everything = await shown();
    expect(everything).toHaveLength(300);
    expect(everything).not.toContain('z0');
    expect(await shown('&folder=Quiet')).toEqual(['z0', 'z1']);
    expect(await shown('&folder=Loud')).toHaveLength(300);
  });

  it('shows a feed’s posts in each of its folders, and once in the whole river', async () => {
    const { shown } = await appWith(folder('One', 'a', 'b') + folder('Two', 'a') + feed('c'), {
      a: [1],
      b: [2],
      c: [3],
    });
    expect(await shown('&folder=One')).toEqual(['a0', 'b0']);
    expect(await shown('&folder=Two')).toEqual(['a0']);
    for (const query of ['', '&folder=', '&folder=%20'])
      expect(await shown(query)).toEqual(['a0', 'b0', 'c0']);
  });

  it('answers 404 for a folder the list does not have, and an empty river for one without posts', async () => {
    const { river, shown } = await appWith(folder('One', 'a') + feed('b'), { b: [1] });
    const missing = await river('&folder=one');
    expect(missing.status).toBe(404);
    expect(missing.headers.get('cache-control')).toBe('no-store');
    expect(await missing.json()).toEqual({ message: 'This list has no folder with that name.' });
    expect(await shown('&folder=One')).toEqual([]);
  });

  it('follows a list that only moves its feeds between folders', async () => {
    const { read, shown } = await appWith(folder('One', 'a') + folder('Two', 'b'), {
      a: [1],
      b: [2],
    });
    const change = await read(folder('One', 'a', 'b'));
    expect(change).toEqual({ joined: [], left: [], created: 0 });
    expect(await shown('&folder=One')).toEqual(['a0', 'b0']);
  });

  it('keeps a feed that moved in the folders of all its addresses', async () => {
    const list = folder('Old', 'a') + folder('New', 'b');
    const { store, read, shown } = await appWith(list, { a: [1], b: [2] });
    store.feedAliases.move(url('a'), url('b'), new Set());
    await read(list);
    expect(await shown('&folder=Old')).toEqual(['b0']);
    expect(await shown('&folder=New')).toEqual(['b0']);
  });
});

describe('everything but the river page and its API', () => {
  it('is the same with folders as without, whatever folder is asked for', async () => {
    const posts = { a: [1], b: [2] };
    const [withFolders, flat] = await Promise.all([
      appWith(folder('One', 'a') + folder('Two', 'b'), posts),
      appWith(feed('a') + feed('b'), posts),
    ]);
    const timeless = (text: string) => text.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'T');
    for (const path of [
      `/getriverfromopml?url=${q(LIST)}`,
      `/getfeedlistfromopml?url=${q(LIST)}`,
      `${PAGE}river.json`,
      `${PAGE}blogroll.json`,
      `${PAGE}blogroll`,
      `${PAGE}embed`,
    ]) {
      const asked = `${path}${path.includes('?') ? '&' : '?'}folder=Nope`;
      const res = await withFolders.get(asked);
      expect([path, res.status]).toEqual([path, 200]);
      expect(timeless(await res.text())).toBe(timeless(await (await flat.get(path)).text()));
    }
  });
});

describe('the river page’s folder menu', () => {
  // The first folder names Last's only feed before Last does, and Middle comes between.
  const LISTED = folder('R&amp;D é', 'a') + folder('Middle', 'b') + folder('Last', 'a');

  it('links to the whole river and to each folder, in the list’s order', async () => {
    const { get } = await appWith(LISTED);
    expect(await menuOf(await get(PAGE))).toEqual({
      button: 'All folders',
      links: [
        ['All folders', PAGE],
        ['R&amp;D é', `${PAGE}?folder=R%26D%20%C3%A9`],
        ['Middle', `${PAGE}?folder=Middle`],
        ['Last', `${PAGE}?folder=Last`],
      ],
      current: 'All folders',
    });
  });

  it('leads to a page that shows the folder and names it', async () => {
    const { get } = await appWith(LISTED);
    const res = await get(`${PAGE}?folder=R%26D%20%C3%A9`);
    expect(res.status).toBe(200);
    const page = await res.clone().text();
    expect(page).toContain('folder="R&amp;D é"></river-river>');
    expect(page).toContain('<title>Blogs: R&amp;D é · RiverWomp</title>');
    expect(await menuOf(res)).toMatchObject({ button: 'R&amp;D é', current: 'R&amp;D é' });
  });

  it('is missing when there is nothing to choose between', async () => {
    const without = async (body: string) => {
      const res = await (await appWith(body)).get(PAGE);
      expect(res.status).toBe(200);
      const page = await res.text();
      expect(page).not.toContain('<details');
      expect(page).not.toContain('folder');
    };
    await without(feed('a'));
    await without(folder('Everything', 'a', 'b'));
    const { get } = await appWith(folder('Most', 'a') + feed('b'));
    expect((await menuOf(await get(PAGE)))?.links).toHaveLength(2);
  });

  it('is replaced by a way back when the address names an unknown folder', async () => {
    const { get } = await appWith(LISTED);
    const res = await get(`${PAGE}?folder=%3Cb%3E`);
    expect(res.status).toBe(404);
    const page = await res.text();
    expect(page).toContain('Blogs has no folder named “&lt;b&gt;”.');
    expect(page).toContain(`href="${PAGE}">See the whole river</a>`);
    expect(page).not.toContain('<river-river');
  });
});
