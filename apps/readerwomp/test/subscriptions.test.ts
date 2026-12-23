import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { APP_URL, labApp } from './lab-app.ts';
import { ADA, Lab } from './lab.ts';

const INCLUDED_LIST = 'https://list.example/x.opml';

let lab: Lab;
let app: ReturnType<typeof labApp>;

beforeEach(async () => {
  lab = new Lab();
  app = labApp({ ...lab, clock: () => lab.now });
  lab.changeList({
    folders: [
      { id: 'news', title: 'News & more' },
      { id: 'tech', title: 'Tech' },
    ],
  });
  lab.addFeed('https://a.example/', 'news');
  lab.addFeed('https://b.example/');
  await lab.sync();
});

interface Page {
  status: number;
  /** Where the browser went after the form. */
  location: string | null;
  body: string;
}

async function open(path: string, person = 'ada'): Promise<Page> {
  const response = await app.request(path, { headers: { 'x-person': person } });
  return {
    status: response.status,
    location: response.headers.get('location'),
    body: await response.text(),
  };
}

/** Sends a form, and gives the page that the browser shows after it. */
async function submit(
  path: string,
  fields: Record<string, string> | [string, string][] = {},
  { person = 'ada', origin = APP_URL } = {},
): Promise<Page> {
  const response = await app.request(`/subscriptions${path}`, {
    method: 'POST',
    headers: { 'x-person': person, origin },
    body: new URLSearchParams(fields),
  });
  const { status, headers } = response;
  const location = headers.get('location');
  if (location === null) return { status, location, body: await response.text() };
  return { ...(await open(location, person)), status, location };
}

const idOf = (url: string) => lab.store.feeds.idAt(ADA, url as never)!;
/** The person's feeds as OpmlWomp has them, each with its folder. */
const inOpmlWomp = () =>
  Object.fromEntries(
    lab.list.feeds.map(({ feedUrl, folderId }) => [
      feedUrl,
      lab.list.folders.find(({ id }) => id === folderId)?.title ?? null,
    ]),
  );
/** The same as ReaderWomp shows them. */
const here = () =>
  Object.fromEntries(
    lab.subscriptions().feeds.map(({ url, folders }) => [url, folders[0]?.title ?? null]),
  );
/** What a browser sends for the form with a title on a page, when the person changes nothing. */
function fieldsOf({ body }: Page): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const [input] of body.matchAll(/<input[^>]*>/g)) {
    const name = /name="([^"]*)"/.exec(input)?.[1];
    if (name !== undefined) fields[name] = unescaped(/value="([^"]*)"/.exec(input)?.[1] ?? '');
  }
  const select = /<select[^>]*name="([^"]*)"/.exec(body)?.[1];
  const chosen = /<option value="([^"]*)"\s+selected/.exec(body)?.[1] ?? '';
  return select === undefined ? fields : { ...fields, [select]: unescaped(chosen) };
}
const unescaped = (value: string) => value.replaceAll('&amp;', '&');
const text = (page: Page) => page.body.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

describe('managing subscriptions', () => {
  it('starts from the sidebar, and shows every feed and folder', async () => {
    assert.match((await open('/')).body, /href="\/subscriptions"[\s\S]*Manage subscriptions/);
    const page = await open('/subscriptions');
    assert.match(
      text(page),
      /2 feeds.*b\.example.*News &amp; more 1 feed.*a\.example.*Tech 0 feeds/,
    );
    assert.match(page.body, /href="https:\/\/opml\.example\/lists\/list"/);
  });

  it('adds a feed to a folder, and shows it at once', async () => {
    const page = await submit('/feeds', { address: 'https://new.example/', folder: 'Tech' });
    assert.equal(page.status, 303);
    assert.match(text(page), /Added Title of https:\/\/new\.example\//);
    assert.equal(inOpmlWomp()['https://new.example/'], 'Tech');
    assert.equal(here()['https://new.example/'], 'Tech');
    const feed = await open(`/?feed=${idOf('https://new.example/')}`);
    assert.match(text(feed), /RiverWomp has not read this feed yet/);
  });

  it('leaves a feed in the folder it is in, and offers to move it', async () => {
    const page = await submit('/feeds', { address: 'https://a.example/', folder: 'Tech' });
    assert.match(
      text(page),
      /in your list already, in the folder “News &amp; more”.*Move it to “Tech”/,
    );
    assert.equal(here()['https://a.example/'], 'News & more');
    const [, action] = /action="\/subscriptions([^"]*\/edit)"/.exec(page.body)!;
    const moved = await submit(action!, { folder: 'Tech' });
    assert.equal(here()['https://a.example/'], 'Tech');
    assert.match(text(moved), /Saved Title of https:\/\/a\.example\//);
  });

  it('offers no move when no folder was chosen', async () => {
    const page = await submit('/feeds', { address: 'https://a.example/', folder: '' });
    assert.match(text(page), /in your list already/);
    assert.doesNotMatch(page.body, /Move it to/);
  });

  it('puts a feed that is in no folder into the one chosen', async () => {
    const page = await submit('/feeds', { address: 'https://b.example/', folder: 'Tech' });
    assert.match(text(page), /was in your list already, in no folder/);
    assert.equal(here()['https://b.example/'], 'Tech');
  });

  it('lets the person choose when an address has several feeds', async () => {
    const feeds = ['https://b.example/', 'https://x.example/1', 'https://x.example/2'];
    lab.opmlWomp.sites.set('x.example', feeds);
    const page = await submit('/feeds', { address: 'x.example', folder: 'Tech' });
    assert.match(text(page), /That address has 3 feeds.*b\.example\/ Already in your list/);
    assert.equal(lab.list.feeds.length, 2);

    lab.opmlWomp.emptyAddresses.add('https://x.example/2');
    const after = await submit('/feeds/chosen', [
      ['folder', 'Tech'],
      ['feed', 'https://x.example/1'],
      ['feed', 'https://x.example/2'],
    ]);
    assert.match(text(after), /Added 1 feed\..*could not read 1 feed, so it was not added/);
    assert.equal(here()['https://x.example/1'], 'Tech');
  });

  it('says that an address is a list of feeds', async () => {
    lab.opmlWomp.listAddresses.add(INCLUDED_LIST);
    const page = await submit('/feeds', { address: INCLUDED_LIST });
    assert.match(text(page), /your list now includes it/);
  });

  it('renames and moves a feed', async () => {
    const path = `/feeds/${idOf('https://a.example/')}/edit`;
    const form = await open(`/subscriptions${path}`);
    assert.match(form.body, /value="News &amp; more"\s+selected/);
    await submit(path, { title: 'Mine <b>', folder: '' });
    assert.equal(here()['https://a.example/'], null);
    assert.match((await open('/')).body, /Mine &lt;b&gt;/);
  });

  it('asks before removing a feed, and says what happens to its posts', async () => {
    const path = `/feeds/${idOf('https://a.example/')}/remove`;
    assert.match(text(await open(`/subscriptions${path}`)), /starred.*for good.*30 days/);
    assert.equal(lab.list.feeds.length, 2);
    assert.match(text(await submit(path)), /Removed Title of https:\/\/a\.example\//);
    assert.deepEqual(here(), { 'https://b.example/': null });
    assert.match(text(await submit(path)), /Removed/, 'sent twice');
  });

  it('makes, renames and deletes a folder, and keeps its feeds', async () => {
    await submit('/folders', { title: 'New' });
    assert.match(text(await open('/subscriptions')), /New 0 feeds/);
    await submit('/folders/news/edit', { title: 'Old' });
    assert.equal(here()['https://a.example/'], 'Old');
    const question = await open('/subscriptions/folders/news/delete');
    assert.match(text(question), /You keep the 1 feed in it.*Delete folder, keep its feeds/);
    assert.match(text(await submit('/folders/news/delete')), /The folder is deleted/);
    assert.deepEqual(here(), { 'https://a.example/': null, 'https://b.example/': null });
  });

  it('leads back from a feed or folder that is gone', async () => {
    for (const path of ['feeds/99/edit', 'feeds/99/remove', 'folders/x/edit', 'folders/x/delete']) {
      assert.equal((await open(`/subscriptions/${path}`)).location, '/subscriptions', path);
    }
    assert.match(text(await submit('/feeds/99/edit', { title: 'x' })), /no such feed/);
    assert.match(text(await submit('/folders/x/edit', { title: 'x' })), /no such folder/);
  });
});

describe('saving a form after the list changed elsewhere', () => {
  const feed = () => lab.list.feeds.find(({ feedUrl }) => feedUrl === 'https://a.example/')!;
  const path = () => `/feeds/${idOf('https://a.example/')}/edit`;

  it('leaves the folder as it is when only the title was changed', async () => {
    const fields = fieldsOf(await open(`/subscriptions${path()}`));
    feed().folderId = 'tech';
    await submit(path(), { ...fields, title: 'Mine' });
    assert.equal(feed().title, 'Mine');
    assert.equal(inOpmlWomp()['https://a.example/'], 'Tech');
  });

  it('does not make a folder again that has a new name', async () => {
    const fields = fieldsOf(await open(`/subscriptions${path()}`));
    await submit('/folders/news/edit', { title: 'Old' });
    await submit(path(), { ...fields, title: 'Mine' });
    assert.deepEqual(
      lab.list.folders.map(({ title }) => title),
      ['Old', 'Tech'],
    );
    assert.equal(inOpmlWomp()['https://a.example/'], 'Old');
  });

  it('leaves the title as it is when only the folder was changed', async () => {
    feed().title = 'From OpmlWomp';
    const fields = fieldsOf(await open(`/subscriptions${path()}`));
    await submit(path(), { ...fields, folder: 'Tech' });
    assert.equal(feed().title, 'From OpmlWomp');
    assert.equal(inOpmlWomp()['https://a.example/'], 'Tech');
  });

  it('still sends only what the person changed when the first try failed', async () => {
    const fields = fieldsOf(await open(`/subscriptions${path()}`));
    lab.opmlWomp.failure = new Response('', { status: 502 });
    const failed = await submit(path(), { ...fields, title: 'Mine' });
    lab.opmlWomp.failure = undefined;
    feed().folderId = 'tech';
    await submit(path(), fieldsOf(failed));
    assert.equal(feed().title, 'Mine');
    assert.equal(inOpmlWomp()['https://a.example/'], 'Tech');
  });

  it('shows a folder by its new name after a try that failed', async () => {
    const fields = fieldsOf(await open(`/subscriptions${path()}`));
    await submit('/folders/news/edit', { title: 'Old' });
    const failed = await submit(path(), { ...fields, title: ' ' });
    assert.equal(failed.status, 422);
    await submit(path(), { ...fieldsOf(failed), title: 'Mine' });
    assert.equal(feed().title, 'Mine');
    assert.equal(inOpmlWomp()['https://a.example/'], 'Old');
  });

  it('changes nothing when the person changed nothing', async () => {
    const forFeed = fieldsOf(await open(`/subscriptions${path()}`));
    const forFolder = fieldsOf(await open('/subscriptions/folders/news/edit'));
    feed().title = 'From OpmlWomp';
    lab.list.folders[0]!.title = 'Old';
    await submit(path(), forFeed);
    await submit('/folders/news/edit', forFolder);
    assert.equal(feed().title, 'From OpmlWomp');
    assert.equal(lab.list.folders[0]!.title, 'Old');
  });
});

describe('the feeds of an included list', () => {
  beforeEach(async () => {
    lab.riverWomp.addFeed('https://shared.example/', { folder: 'Shared', from: INCLUDED_LIST });
    await lab.sync();
  });

  it('are shown with why they cannot be changed, and where they can', async () => {
    const page = await open('/subscriptions');
    assert.match(text(page), /Shared 1 feed These feeds come from another list.*only there/);
    assert.match(page.body, new RegExp(`href="${INCLUDED_LIST}"`));
    assert.doesNotMatch(page.body, new RegExp(`feeds/${idOf('https://shared.example/')}/`));
  });

  it('are left alone by a form that names them', async () => {
    const id = idOf('https://shared.example/');
    for (const path of [`/feeds/${id}/edit`, `/feeds/${id}/remove`]) {
      const page = await submit(path, { title: 'Mine' });
      assert.equal(page.status, 422);
      assert.match(text(page), /comes from another list that your list includes/);
    }
    assert.equal(here()['https://shared.example/'], 'Shared');
  });

  it('stay when the person removes the same feed from their own list', async () => {
    lab.changeList({
      feeds: [
        ...lab.list.feeds,
        { ...lab.list.feeds[0]!, id: 'own', feedUrl: 'https://shared.example/' as never },
      ],
    });
    await lab.sync();
    const path = `/feeds/${idOf('https://shared.example/')}/remove`;
    assert.match(text(await open(`/subscriptions${path}`)), /You still get its posts in “Shared”/);
    await submit(path);
    assert.equal(here()['https://shared.example/'], 'Shared');
  });
});

describe('a change that OpmlWomp does not make', () => {
  it('is told beside the field, which keeps what was typed', async () => {
    lab.opmlWomp.emptyAddresses.add('nothing.example');
    const added = await submit('/feeds', { address: 'nothing.example', folder: 'Tech' });
    assert.equal(added.status, 422);
    assert.match(added.body, /value="nothing\.example"[\s\S]*value="Tech" selected/);
    assert.match(text(added), /OpmlWomp says nothing-found/);

    const taken = await submit('/folders/news/edit', { title: 'Tech' });
    assert.match(taken.body, /value="Tech"[\s\S]*OpmlWomp says taken/);
    const blank = await submit(`/feeds/${idOf('https://a.example/')}/edit`, { title: ' ' });
    assert.match(blank.body, /aria-invalid="true"[\s\S]*OpmlWomp says invalid-request/);
    assert.deepEqual(here(), inOpmlWomp());
  });

  const feedA = () => `/feeds/${idOf('https://a.example/')}`;
  const changes: Record<string, () => Promise<Page>> = {
    'adding a feed': () => submit('/feeds', { address: 'typed.example' }),
    'adding chosen feeds': () => submit('/feeds/chosen', { feed: 'https://x.example/1' }),
    'editing a feed': () => submit(`${feedA()}/edit`, { title: 'typed.example', folder: '' }),
    'removing a feed': () => submit(`${feedA()}/remove`),
    'making a folder': () => submit('/folders', { title: 'typed.example' }),
    'renaming a folder': () => submit('/folders/news/edit', { title: 'typed.example' }),
    'deleting a folder': () => submit('/folders/news/delete'),
  };

  for (const [name, change] of Object.entries(changes)) {
    it(`is told while OpmlWomp is away: ${name}`, async () => {
      const before = here();
      lab.opmlWomp.failure = new Response('', { status: 502 });
      const page = await change();
      assert.equal(page.status, 503);
      assert.match(text(page), /This is not saved\. OpmlWomp did not give an answer/);
      if (!/remov|delet|chosen/.test(name)) assert.match(page.body, /value="typed\.example"/);
      assert.deepEqual(here(), before);
    });
  }

  it('is told when the connection has ended, with the way to connect again', async () => {
    lab.opmlWomp.refusal = 'invalid_grant';
    const page = await submit('/feeds', { address: 'typed.example' });
    assert.match(page.body, /connection has ended[\s\S]*return_to=%2Fsubscriptions/);
    assert.match(page.body, /value="typed\.example"/);
  });

  it('is told when the list is deleted, with the way to choose another', async () => {
    lab.opmlWomp.lists.ada = [];
    const page = await submit('/feeds', { address: 'typed.example' });
    assert.match(text(page), /no longer in OpmlWomp\. Unlink it in settings/);
    assert.equal(lab.subscriptions().feeds.length, 2);
  });
});

describe('a change that OpmlWomp makes when the list cannot be read after it', () => {
  const SAVED = /This is saved in OpmlWomp, but ReaderWomp could not read the list after that/;
  beforeEach(() => {
    lab.opmlWomp.isUnreadable = true;
  });

  it('is told as saved', async () => {
    const feed = `/feeds/${idOf('https://a.example/')}`;
    for (const [path, fields] of [
      ['/feeds', { address: 'https://new.example/' }],
      [`${feed}/edit`, { title: 'Mine' }],
      ['/folders', { title: 'New' }],
      ['/folders/news/edit', { title: 'Old' }],
      ['/folders/news/delete', {}],
      [`${feed}/remove`, {}],
    ] as const) {
      const page = await submit(path, fields);
      assert.match(text(page), SAVED, path);
      assert.doesNotMatch(text(page), /not saved/, path);
    }
    assert.deepEqual(inOpmlWomp(), { 'https://b.example/': null, 'https://new.example/': null });
  });

  it('is told with the chosen feeds that were not added', async () => {
    lab.opmlWomp.emptyAddresses.add('https://x.example/2');
    const feeds = ['https://x.example/1', 'https://x.example/2'];
    const some = await submit(
      '/feeds/chosen',
      feeds.map((url): [string, string] => ['feed', url]),
    );
    assert.match(text(some), SAVED);
    assert.match(text(some), /could not read 1 feed, so it was not added/);
    const none = await submit('/feeds/chosen', { feed: 'https://x.example/2' });
    assert.doesNotMatch(text(none), SAVED);
    assert.match(text(none), /could not read 1 feed, so it was not added/);
  });

  it('is not told when nothing was changed', async () => {
    lab.opmlWomp.sites.set('x.example', ['https://x.example/1', 'https://x.example/2']);
    assert.match(text(await submit('/feeds', { address: 'x.example' })), /has 2 feeds/);
    const kept = await submit('/feeds', { address: 'https://a.example/', folder: 'Tech' });
    assert.match(text(kept), /in your list already.*Move it to “Tech”/);
  });
});

describe('a form that is not the person’s own', () => {
  it('is refused when another site sent it', async () => {
    const stranger = { origin: 'https://evil.example' };
    const id = idOf('https://a.example/');
    for (const path of ['/feeds', '/feeds/chosen', '/folders', `/feeds/${id}/remove`]) {
      assert.equal((await submit(path, { address: 'x', title: 'x' }, stranger)).status, 403, path);
    }
    assert.equal(lab.list.feeds.length, 2);
  });

  it('changes nothing of someone else, whatever ids it names', async () => {
    const { setups } = lab.store;
    const connection = { scopes: [], connectedAt: lab.now, refreshToken: 'connection of bea' };
    setups.keepConnection('bea' as never, {
      ...connection,
      scopes: ['opmlwomp.lists.read', 'opmlwomp.lists.write'],
    });
    lab.opmlWomp.lists.bea = [{ id: 'beas', title: 'Bea' }];
    setups.linkList('bea' as never, 'beas');
    setups.keepRiver('bea' as never, { id: 'beas river', isOurs: true }, new Date(0));
    const id = idOf('https://a.example/');
    const before = structuredClone(lab.list);
    for (const [path, title] of [
      [`/feeds/${id}/edit`, 'x'],
      [`/feeds/${id}/remove`, ''],
      ['/folders/news/edit', 'x'],
      ['/folders/news/delete', ''],
    ] as const) {
      const page = await submit(path, { title }, { person: 'bea' });
      assert.doesNotMatch(page.body, /a\.example|News &amp;/, path);
    }
    assert.doesNotMatch(
      (await open(`/subscriptions?done=removed&feed=${id}`, 'bea')).body,
      /a\.ex/,
    );
    assert.deepEqual(lab.list, before);
  });

  it('leads someone who has not set ReaderWomp up to setup', async () => {
    assert.equal((await open('/subscriptions', 'carl')).location, '/setup');
    assert.equal((await submit('/feeds', { address: 'x' }, { person: 'carl' })).location, '/setup');
  });
});
