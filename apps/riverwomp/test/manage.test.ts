import { headerSignIn } from '@wompland/oidc-client/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Store } from '../src/db/store.ts';
import { LOCAL_OWNER, ownerId } from '../src/owner.ts';
import { openConfig } from './support/config.ts';
import { LIST, ago, seed, setup } from './support/http-app.ts';
import { browserOf } from './support/sign-in.ts';

const ADAS = 'https://ada.example/list.opml';

let store: Store;
let app: ReturnType<typeof setup>['app'];
let ada: ReturnType<typeof browserOf>;
let bob: ReturnType<typeof browserOf>;

beforeEach(() => {
  store = seed();
  ({ app } = setup({ store, signIn: headerSignIn }));
  ada = browserOf(app, 'id-ada');
  bob = browserOf(app, 'id-bob');
});

/** Adds a river through the form, and gives its id. */
async function add(person: string, form: Record<string, string>): Promise<string> {
  const res = await browserOf(app, person).post('/rivers', form);
  expect([res.status, res.headers.get('location')]).toEqual([303, '/']);
  return store.rivers.listFor(ownerId(person)).at(-1)!.id;
}

async function pageText(res: Response | Promise<Response>): Promise<string> {
  return (await (await res).text()).replace(/\s+/g, ' ');
}

/** The value a page's form shows in a field. */
const valueIn = (page: string, field: string) =>
  new RegExp(`<input[^>]* value="([^"]*)"[^>]* name="${field}"`).exec(page)?.[1];

describe('signing in', () => {
  it.each(['/rivers/new', '/rivers/x/edit', '/rivers/x/delete', '/nope'])(
    'is needed for %s',
    async (path) => {
      expect((await app.request(path)).headers.get('location')).toBe('/auth/login');
    },
  );

  it.each([
    '/healthz',
    '/r/local/',
    '/r/local/example/',
    '/r/local/example/blogroll',
    '/r/local/example/river.json',
    '/r/local/example/blogroll.json',
    '/static/client/river-river.js',
    `/api/river?url=${encodeURIComponent(LIST)}`,
  ])('is not needed for %s', async (path) => {
    expect((await app.request(path)).status).toBe(200);
  });

  it('is not needed for a public address that shows nothing', async () => {
    expect((await app.request('/r/local/example/nope')).status).toBe(404);
  });

  it('brings the person’s username, and later a new one', async () => {
    await add('id-ada', { url: ADAS, slug: 'news' });
    const named = await pageText(browserOf(app, 'id-ada ada 100').get('/'));
    expect(named).toContain('href="/r/ada/news/"');
    await browserOf(app, 'id-ada countess 200').get('/');
    const moved = await app.request('/r/ada/news/');
    expect(moved.headers.get('location')).toBe('/r/countess/news/');
  });

  it('is off when RiverWomp runs open, and the rivers then belong to the local owner', async () => {
    const open = browserOf(setup({ store }).app, '');
    expect((await open.post('/rivers', { url: ADAS, slug: 'mine' })).status).toBe(303);
    expect(store.rivers.findBySlug(LOCAL_OWNER, 'mine')?.opmlUrl).toBe(ADAS);
  });
});

describe('the homepage', () => {
  it('tells someone who is not signed in what RiverWomp is, and how to sign in', async () => {
    const res = await app.request('/');
    expect(res.status).toBe(200);
    const page = await pageText(res);
    expect(page).toContain('river-of-news feed reader');
    expect(page).toContain('href="/auth/login?return_to=%2F"');
  });

  it('tells site owners how RiverWomp identifies itself', async () => {
    const { userAgent } = openConfig();
    expect(userAgent).toMatch(/^RiverWomp\/\S+ \(\+https:\/\/river\.wompland\.com\)$/);
    expect(await pageText(app.request('/'))).toContain(
      `<code class="font-mono">${userAgent}</code>`,
    );
  });

  it('tells site owners how to make RiverWomp stop polling a feed', async () => {
    const page = await pageText(app.request('/'));
    expect(page).toContain('To stop it polling a feed, answer that feed’s URL with');
    expect(page).toContain('<code class="font-mono whitespace-nowrap">410 Gone</code>');
  });

  it('runs no scripts and loads nothing from elsewhere', async () => {
    const csp = (await app.request('/')).headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toContain('script-src');
  });

  it('gives way to the person’s rivers once they are signed in', async () => {
    expect(await pageText(ada.get('/'))).toContain('Your rivers');
  });

  it('is not shown when RiverWomp runs open', async () => {
    expect(await pageText(setup({ store }).app.request('/'))).toContain('Your rivers');
  });
});

describe('your rivers', () => {
  it('invites someone with none to add one, without a link to a page that is not there', async () => {
    const page = await pageText(ada.get('/'));
    expect(page).toContain('href="/rivers/new"');
    expect(page).not.toContain('href="/r/');
  });

  it('shows only the person’s own, with links to each one’s pages, list and forms', async () => {
    const id = await add('id-ada', { url: ADAS, slug: 'news', title: 'My <news>' });
    const page = await pageText(ada.get('/'));
    expect(page).toContain('My &lt;news&gt;');
    for (const href of [
      '/r/id-ada/',
      '/r/id-ada/news/',
      '/r/id-ada/news/blogroll',
      ADAS,
      `/rivers/${id}/edit`,
      `/rivers/${id}/delete`,
    ]) {
      expect(page).toContain(`href="${href}"`);
    }
    expect(page).toContain('Not checked yet');
    expect(page).not.toContain('Example');
  });

  it('shows how many feeds a list has, when it was checked, and why that failed', async () => {
    await add('id-ada', { url: LIST, slug: 'shared' });
    expect(await pageText(ada.get('/'))).toMatch(
      /4 feeds, checked <time datetime="[^"]+">4 days ago<\/time>/,
    );
    store.lists.recordError(LIST, { message: 'HTTP 410', now: ago(2.5) });
    const failed = await pageText(ada.get('/'));
    expect(failed).toContain('2 hours ago');
    expect(failed).toContain('Could not read the list: HTTP 410');
  });

  it('loads nothing but RiverWomp’s own files, and lets sign-out go on to the sign-in service', async () => {
    const config = openConfig({
      OIDC_ISSUER: 'https://auth.example',
      OIDC_CLIENT_ID: 'riverwomp',
      OIDC_CLIENT_SECRET: 'secret',
      APP_URL: 'https://river.example',
      SESSION_SECRET: 'x'.repeat(32),
    });
    const res = await browserOf(setup({ config, signIn: headerSignIn }).app, 'id-ada').get('/');
    expect((res.headers.get('content-security-policy') ?? '').split('; ').sort()).toEqual(
      [
        "default-src 'none'",
        "manifest-src 'self'",
        "frame-ancestors 'none'",
        "base-uri 'none'",
        "script-src 'self'",
        "style-src 'self'",
        "font-src 'self'",
        "connect-src 'self'",
        "img-src 'self' https:",
        "form-action 'self' https://auth.example",
      ].sort(),
    );
  });
});

describe('adding a river', () => {
  it('publishes it at once, with a slug made from the address when there is none', async () => {
    await add('id-ada', { url: ADAS, title: 'News' });
    const page = await app.request('/r/id-ada/ada-example-list/');
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('News');
    expect((await app.request('/r/id-ada/ada-example-list/river.json')).status).toBe(200);
    expect((await app.request(`/getriverfromopml?url=${encodeURIComponent(ADAS)}`)).status).toBe(
      200,
    );
  });

  it('fills in the form from the query', async () => {
    const query = new URLSearchParams({ url: ADAS, slug: 'news', title: 'The "News"' });
    const page = await pageText(ada.get(`/rivers/new?${query}`));
    expect(valueIn(page, 'url')).toBe(ADAS);
    expect(valueIn(page, 'slug')).toBe('news');
    expect(valueIn(page, 'title')).toBe('The &quot;News&quot;');
  });

  it('shows what is wrong beside each field, and keeps what the person typed', async () => {
    const res = await ada.post('/rivers', {
      url: 'ftp://ada.example/',
      slug: 'My Slug',
      title: 'News',
      description: 'All of </textarea> it',
    });
    expect(res.status).toBe(400);
    const page = await pageText(res);
    for (const field of ['url', 'slug']) {
      expect(page).toMatch(
        new RegExp(`name="${field}" aria-describedby="${field}-error ${field}-hint" aria-invalid`),
      );
      expect(page).toContain(`id="${field}-error"`);
    }
    expect(page).not.toContain('id="title-error"');
    expect(valueIn(page, 'url')).toBe('ftp://ada.example/');
    expect(valueIn(page, 'slug')).toBe('My Slug');
    expect(valueIn(page, 'title')).toBe('News');
    expect(page).toContain('All of &lt;/textarea&gt; it</textarea');
    expect(store.rivers.listFor(ownerId('id-ada'))).toEqual([]);
  });

  it('answers 409 for a slug the person already uses, but not one someone else does', async () => {
    await add('id-ada', { url: ADAS, slug: 'news' });
    const res = await ada.post('/rivers', { url: LIST, slug: 'news', title: 'Again' });
    expect(res.status).toBe(409);
    const page = await pageText(res);
    expect(page).toContain('You already have a river with the slug &quot;news&quot;.');
    expect(valueIn(page, 'title')).toBe('Again');
    await add('id-bob', { url: LIST, slug: 'news' });
  });
});

describe('editing a river', () => {
  it('shows its fields, and saves them', async () => {
    const id = await add('id-ada', { url: ADAS, slug: 'news', title: 'News' });
    const form = await pageText(ada.get(`/rivers/${id}/edit`));
    expect([valueIn(form, 'url'), valueIn(form, 'slug'), valueIn(form, 'title')]).toEqual([
      ADAS,
      'news',
      'News',
    ]);
    const saved = await ada.post(`/rivers/${id}`, { url: LIST, slug: 'papers' });
    expect([saved.status, saved.headers.get('location')]).toEqual([303, '/']);
    expect((await app.request('/r/id-ada/news/')).status).toBe(404);
    expect(await (await app.request('/r/id-ada/papers/')).text()).toContain('Head title');
  });

  it('shows the form again for a slug another of their rivers uses', async () => {
    await add('id-ada', { url: ADAS, slug: 'news' });
    const id = await add('id-ada', { url: LIST, slug: 'other' });
    const res = await ada.post(`/rivers/${id}`, { url: LIST, slug: 'news' });
    expect(res.status).toBe(409);
    expect(await pageText(res)).toContain(`action="/rivers/${id}"`);
    expect((await app.request('/r/id-ada/other/')).status).toBe(200);
  });
});

describe('deleting a river', () => {
  it('asks first, then takes its pages away', async () => {
    const id = await add('id-ada', { url: ADAS, slug: 'news', title: 'News' });
    const asked = await pageText(ada.get(`/rivers/${id}/delete`));
    expect(asked).toContain('Delete News?');
    expect(asked).toContain(`action="/rivers/${id}/delete"`);
    expect((await app.request('/r/id-ada/news/')).status).toBe(200);
    const deleted = await ada.post(`/rivers/${id}/delete`);
    expect([deleted.status, deleted.headers.get('location')]).toEqual([303, '/']);
    expect((await app.request('/r/id-ada/news/')).status).toBe(404);
  });

  it('keeps the list working for someone else who follows it, and no longer', async () => {
    const adas = await add('id-ada', { url: ADAS, slug: 'one' });
    const bobs = await add('id-bob', { url: ADAS, slug: 'two' });
    const list = `/getfeedlistfromopml?url=${encodeURIComponent(ADAS)}`;
    await ada.post(`/rivers/${adas}/delete`);
    expect((await app.request('/r/id-bob/two/river.json')).status).toBe(200);
    expect((await app.request(list)).status).toBe(200);
    await bob.post(`/rivers/${bobs}/delete`);
    expect((await app.request(list)).status).toBe(403);
  });
});

describe('someone else’s river', () => {
  it.each([
    ['get', '/edit'],
    ['post', ''],
    ['get', '/delete'],
    ['post', '/delete'],
  ] as const)('is a 404 to %s /rivers/:id%s, and stays as it was', async (method, path) => {
    const id = await add('id-ada', { url: ADAS, slug: 'news' });
    const res = await bob[method](`/rivers/${id}${path}`, { url: LIST, slug: 'taken' });
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('news');
    expect(store.rivers.getOwned(ownerId('id-ada'), id)).toMatchObject({
      opmlUrl: ADAS,
      slug: 'news',
    });
  });
});

describe('a form posted from another site', () => {
  it('is refused, and changes nothing', async () => {
    const id = await add('id-ada', { url: ADAS, slug: 'news' });
    const form = { url: LIST, slug: 'evil' };
    for (const path of ['/rivers', `/rivers/${id}`, `/rivers/${id}/delete`]) {
      expect((await ada.post(path, form, 'https://evil.example')).status).toBe(403);
    }
    expect(store.rivers.listFor(ownerId('id-ada')).map((river) => river.slug)).toEqual(['news']);
  });

  it('is judged by APP_URL when the app has a public one', async () => {
    const config = openConfig({ APP_URL: 'https://river.example' });
    const person = browserOf(setup({ store, config, signIn: headerSignIn }).app, 'id-ada');
    const form = { url: ADAS, slug: 'news' };
    expect((await person.post('/rivers', form, 'http://localhost')).status).toBe(403);
    expect((await person.post('/rivers', form, 'https://river.example')).status).toBe(303);
  });
});
