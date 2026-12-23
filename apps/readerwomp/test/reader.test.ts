import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { APP_URL, labApp } from './lab-app.ts';
import { ADA, Lab } from './lab.ts';

let lab: Lab;
let app: ReturnType<typeof labApp>;

beforeEach(() => {
  lab = new Lab();
  app = labApp({ ...lab, clock: () => lab.now });
});

async function open(path: string, { person = 'ada', cookie = '' } = {}): Promise<string> {
  return (await app.request(path, { headers: { 'x-person': person, cookie } })).text();
}

/** Sends a form as the page does, and gives where it leads. */
async function submit(path: string, fields: Record<string, string>, person = 'ada') {
  const response = await app.request(path, {
    method: 'POST',
    headers: { 'x-person': person, origin: APP_URL },
    body: new URLSearchParams(fields),
  });
  return { status: response.status, location: response.headers.get('location') };
}

/** The titles of the rows on a page, in order. */
const rowsOf = (page: string) =>
  [...page.matchAll(/data-toggle[\s\S]*?<\/span>([\s\S]*?)<\/button>/g)].map(([, title]) =>
    title!.trim().replace('Title of ', ''),
  );
const untilOf = (page: string) => /name="until" value="(\d+)"/.exec(page)![1]!;
const hoursAgo = (hours: number) => new Date(lab.now.getTime() - hours * 3_600_000);

/** Two feeds, one in a folder, with a post each hour. The newest is `a1`. */
async function publishSome(): Promise<void> {
  lab.changeList({ folders: [{ id: 'news', title: 'News & more' }] });
  const a = lab.addFeed('https://a.example/', 'news');
  const b = lab.addFeed('https://b.example/');
  lab.riverWomp.publish(a, 'a1', hoursAgo(1));
  lab.riverWomp.publish(b, 'b2', hoursAgo(2));
  lab.riverWomp.publish(a, 'a3', hoursAgo(3));
  await lab.sync();
}

describe('the reader', () => {
  beforeEach(publishSome);

  it('lists what is unread in a folder, a feed or everything, in both orders', async () => {
    const feedA = lab.subscriptions().feeds.find(({ url }) => url === 'https://a.example/')!.id;
    assert.deepEqual(rowsOf(await open('/')), ['a1', 'b2', 'a3']);
    assert.deepEqual(rowsOf(await open('/?order=oldest')), ['a3', 'b2', 'a1']);
    assert.deepEqual(rowsOf(await open('/?folder=News+%26+more')), ['a1', 'a3']);
    assert.deepEqual(rowsOf(await open(`/?feed=${feedA}`)), ['a1', 'a3']);
  });

  it('leads back to everything from a feed or folder that is gone', async () => {
    for (const query of ['feed=99', 'folder=Gone']) {
      const response = await app.request(`/?${query}`, { headers: { 'x-person': 'ada' } });
      assert.equal(response.headers.get('location'), '/');
    }
  });

  it('puts posts under the days of the person’s own time zone', async () => {
    lab.now = new Date('2026-12-02T06:00:00Z');
    const days = (page: string) => [...page.matchAll(/data-day="([^"]+)"/g)].map(([, day]) => day);
    lab.riverWomp.publish(lab.riverWomp.feeds[0]!, 'late', new Date('2026-12-02T03:00:00Z'));
    await lab.sync();
    assert.deepEqual(days(await open('/')), ['2026-12-02', '2026-12-01']);
    const chicago = { cookie: 'readerwomp_zone=America%2FChicago' };
    assert.deepEqual(days(await open('/', chicago)), ['2026-12-01']);
    assert.deepEqual(days(await open('/', { cookie: 'readerwomp_zone=Mars' })).length, 2);
  });

  it('gives a long list in parts that together have every post once', async () => {
    const feed = lab.riverWomp.feeds[0]!;
    for (let i = 0; i < 120; i++) lab.riverWomp.publish(feed, `more${i}`, hoursAgo(4 + i / 10));
    await lab.sync();
    const seen: string[] = [];
    let path: string | undefined = '/posts?';
    while (path !== undefined) {
      const part = await open(path);
      seen.push(...rowsOf(part));
      const more = /href="\/(\?[^"]*after=[^"]*)"/.exec(part)?.[1];
      path = more && `/posts${more.replaceAll('&amp;', '&')}`;
    }
    assert.equal(seen.length, 123);
    assert.equal(new Set(seen).size, 123);
  });

  it('says which womp is away, and still shows the posts', async () => {
    lab.riverWomp.failure = 503;
    await lab.sync();
    const page = await open('/');
    assert.match(page, /RiverWomp stopped working/);
    assert.doesNotMatch(page, /OpmlWomp stopped working/);
    assert.equal(rowsOf(page).length, 3);
  });

  it('shows nothing of it to someone else', async () => {
    const id = lab.idOf('a1');
    lab.store.setups.linkList('bob' as typeof ADA, 'list');
    for (const path of [`/posts/${id}`, '/icons/1']) {
      const response = await app.request(path, { headers: { 'x-person': 'bob' } });
      assert.equal(response.status, 404);
    }
    assert.deepEqual(rowsOf(await open('/posts', { person: 'bob' })), []);
    await submit('/marks', { read: String(id) }, 'bob');
    assert.equal(lab.guids('unread').length, 3);
  });
});

describe('an open post', () => {
  beforeEach(publishSome);

  it('is read, and in the list again after a reload until another is opened', async () => {
    const { location } = await submit('/open', { back: '?', post: String(lab.idOf('b2')) });
    const [path] = location!.split('#');
    const page = await open(path!);
    assert.deepEqual(rowsOf(page), ['a1', 'b2', 'a3']);
    assert.match(page, /<p>b2<\/p>/);
    assert.deepEqual(lab.guids('unread'), ['a1', 'a3']);
    assert.deepEqual(rowsOf(await open('/')), ['a1', 'a3']);
  });

  it('is where the list starts when it is far down', async () => {
    const feed = lab.riverWomp.feeds[0]!;
    for (let i = 0; i < 120; i++) lab.riverWomp.publish(feed, `more${i}`, hoursAgo(4 + i / 10));
    await lab.sync();
    const id = lab.idOf('more100');
    lab.read('more100');
    const page = await open(`/?post=${id}`);
    assert.deepEqual(rowsOf(page).slice(0, 2), ['more100', 'more101']);
    assert.match(page, /Show the list from its start/);
  });

  it('is not marked by looking at its text alone', async () => {
    assert.match(await open(`/posts/${lab.idOf('a1')}`), /<p>a1<\/p>/);
    assert.equal(lab.guids('unread').length, 3);
  });
});

describe('marking posts', () => {
  beforeEach(publishSome);

  it('takes many at once from the script, also again, and ids that are gone', async () => {
    const a1 = String(lab.idOf('a1'));
    lab.read('b2');
    const body = `read=${a1}&read=999999&unread=${lab.idOf('b2')}&star=${a1}`;
    for (let i = 0; i < 2; i++) {
      const response = await app.request('/marks', {
        method: 'POST',
        headers: {
          'x-person': 'ada',
          origin: APP_URL,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body,
      });
      assert.equal(response.status, 204);
    }
    assert.deepEqual(lab.guids('unread'), ['b2', 'a3']);
    assert.deepEqual(lab.guids('starred'), ['a1']);
  });

  it('goes back to the same list without the script, and never to another site', async () => {
    const read = String(lab.idOf('a1'));
    const back = await submit('/marks', { read, back: '?view=all' });
    assert.equal(back.location, `/?view=all#post-${read}`);
    const evil = await submit('/marks', { read, back: 'https://evil.example/?view=all' });
    assert.equal(evil.location, `/#post-${read}`);
  });

  it('refuses what is not an id', async () => {
    assert.equal((await submit('/marks', { read: '1; DROP TABLE posts' })).status, 400);
  });

  it('all as read leaves what arrived after the page was loaded', async () => {
    const until = untilOf(await open('/'));
    lab.pass({ minutes: 5 });
    lab.riverWomp.publish(lab.riverWomp.feeds[0]!, 'new', hoursAgo(9));
    await lab.sync();
    await submit('/read-all', { back: '?', until });
    assert.deepEqual(lab.guids('unread'), ['new']);
  });

  it('all as read can be undone, and that brings back nothing else', async () => {
    lab.read('b2');
    const until = untilOf(await open('/'));
    const { location } = await submit('/read-all', { back: '?folder=News+%26+more', until });
    const page = await open(location!);
    assert.match(page, /2 posts marked as read/);
    const marked = /name="marked" value="(\d+)"/.exec(page)![1]!;
    await submit('/read-all/undo', { back: '?', marked });
    assert.deepEqual(lab.guids('unread'), ['a1', 'a3']);
  });

  it('all as read can still be undone after asking again with nothing left to mark', async () => {
    const before = lab.guids('unread');
    const until = untilOf(await open('/'));
    const first = await submit('/read-all', { back: '', until });
    const marked = /name="marked" value="(\d+)"/.exec(await open(first.location!))![1]!;
    const second = await submit('/read-all', { back: '', until, marked });
    assert.match(await open(second.location!), /marked as read/);
    await submit('/read-all/undo', { back: '', marked });
    assert.deepEqual(lab.guids('unread'), before);
  });
});

describe('what a page says about its state', () => {
  beforeEach(publishSome);

  const folderIsOpen = (page: string) =>
    /class="folder-toggle"[^>]*aria-expanded="(\w*)"/.exec(page)![1];

  it('a folder stays closed when its posts are shown', async () => {
    assert.equal(folderIsOpen(await open('/?folder=News+%26+more')), 'false');
  });

  it('the folder of the feed that is shown is open', async () => {
    const { id } = lab.subscriptions().feeds.find(({ url }) => url === 'https://a.example/')!;
    assert.equal(folderIsOpen(await open(`/?feed=${id}`)), 'true');
  });

  it('a post is open, read and starred, or not', async () => {
    const [post] = lab.store.posts.ids(ADA, { view: 'all', scope: { kind: 'everything' } });
    const states = async (path: string) => {
      const row = (await open(path)).split(`id="post-${post}"`)[1]!.split('<li')[0]!;
      return [...row.matchAll(/aria-(?:pressed|expanded)="(\w*)"/g)].map(([, state]) => state);
    };
    assert.deepEqual(await states('/?view=all'), ['false', 'false', 'false']);
    lab.store.posts.setRead(ADA, [post!], true, lab.now);
    lab.store.posts.setStarred(ADA, [post!], true, lab.now);
    assert.deepEqual(await states(`/?view=all&post=${post}`), ['true', 'true', 'true']);
  });
});

describe('a page that is open', () => {
  beforeEach(publishSome);

  interface OnPage {
    list?: string;
    since?: string;
    posts?: number[];
  }
  interface Updates {
    newPosts: number;
    posts: { id: number; isRead: boolean; isStarred: boolean }[];
    unread: { all: number; shown: number; feeds: object[]; folders: object[] };
  }
  const ask = (body: string, person = 'ada') =>
    app.request('/updates', {
      method: 'POST',
      headers: { 'x-person': person, origin: APP_URL, 'content-type': 'application/json' },
      body,
    });
  const updates = async ({ list = '', since = '0', posts = [] }: OnPage, person?: string) =>
    (await (await ask(JSON.stringify({ list, since, posts }), person)).json()) as Updates;
  const idsOf = (page: string) =>
    [...page.matchAll(/data-post="(\d+)"/g)].map(([, id]) => Number(id));

  it('hears how many posts came to its list since it was loaded', async () => {
    const since = untilOf(await open('/'));
    assert.equal((await updates({ since })).newPosts, 0);
    lab.pass({ minutes: 5 });
    lab.riverWomp.publish(lab.riverWomp.feeds[1]!, 'new', hoursAgo(9));
    await lab.sync();
    assert.equal((await updates({ since })).newPosts, 1);
    assert.equal((await updates({ list: '?folder=News+%26+more', since })).newPosts, 0);
  });

  it('hears which of its posts were read or starred elsewhere', async () => {
    const [a1, b2, a3] = idsOf(await open('/')) as [number, number, number];
    lab.store.posts.setRead(ADA, [a1], true, lab.now);
    lab.store.posts.setStarred(ADA, [b2], true, lab.now);
    assert.deepEqual((await updates({ posts: [a1, b2, a3] })).posts, [
      { id: a1, isRead: true, isStarred: false },
      { id: b2, isRead: false, isStarred: true },
      { id: a3, isRead: false, isStarred: false },
    ]);
  });

  it('hears what is unread now, in its list and everywhere', async () => {
    const [a1] = idsOf(await open('/'));
    lab.store.posts.setRead(ADA, [a1!], true, lab.now);
    const [a, b] = ['https://a.example/', 'https://b.example/'].map(
      (url) => lab.subscriptions().feeds.find((feed) => feed.url === url)!.id,
    );
    const { unread } = await updates({ list: `?feed=${a}` });
    assert.deepEqual(unread, {
      all: 2,
      shown: 1,
      feeds: [
        { id: a, unread: 1 },
        { id: b, unread: 1 },
      ],
      folders: [{ title: 'News & more', unread: 1 }],
    });
  });

  it('hears nothing of posts that are not the person’s', async () => {
    const posts = idsOf(await open('/'));
    const ofBob = await updates({ posts }, 'bob');
    assert.deepEqual([ofBob.newPosts, ofBob.posts, ofBob.unread.all], [0, [], 0]);
  });

  it('is told when ReaderWomp does not understand it', async () => {
    for (const body of ['', '{}', '{"list":"","since":"x","posts":[]}'])
      assert.equal((await ask(body)).status, 400);
  });
});

describe('the icon of a feed', () => {
  const PNG = Buffer.from('\x89PNG\r\n\x1a\n and a picture', 'latin1');
  const iconOf = async (url: string) => {
    const { id } = lab.subscriptions().feeds.find((feed) => feed.url === url)!;
    const response = await app.request(`/icons/${id}`, { headers: { 'x-person': 'ada' } });
    return { type: response.headers.get('content-type'), body: await response.text() };
  };
  const asked: string[] = [];

  beforeEach(async () => {
    await publishSome();
    asked.length = 0;
    lab.riverWomp.onRequest = (path) => void (path.startsWith('/api/icon') && asked.push(path));
  });

  it('comes from RiverWomp once', async () => {
    lab.riverWomp.icons.set('https://a.example/', PNG);
    await Promise.all([iconOf('https://a.example/'), iconOf('https://a.example/')]);
    assert.equal((await iconOf('https://a.example/')).type, 'image/png');
    assert.equal(asked.length, 1);
  });

  it('is a letter when the site has none, and nothing in the title gets out of it', async () => {
    lab.riverWomp.icons.set('https://a.example/', 'none');
    lab.changeList({
      feeds: lab.list.feeds.map((feed) => ({ ...feed, title: '<script>x</script>' })),
    });
    await lab.sync();
    const { type, body } = await iconOf('https://a.example/');
    assert.equal(type, 'image/svg+xml');
    assert.match(body, />S<\/text>/);
  });

  it('is a letter while RiverWomp is away, which is then left in peace for a minute', async () => {
    lab.riverWomp.failure = 503;
    assert.match((await iconOf('https://a.example/')).body, />T<\/text>/);
    await iconOf('https://b.example/');
    assert.equal(asked.length, 1);
    lab.riverWomp.failure = undefined;
    lab.riverWomp.icons.set('https://a.example/', PNG);
    lab.pass({ minutes: 1 });
    assert.equal((await iconOf('https://a.example/')).type, 'image/png');
  });
});

describe('a page with posts', () => {
  it('lets in no markup of a stranger, whatever RiverWomp passes on', async () => {
    const feed = lab.addFeed('https://a.example/');
    const post = lab.riverWomp.publish(feed, 'x');
    const hostile = `<script>s()</script><style>p{}</style><iframe src="https://e.example"></iframe>
      <form action="/settings/unlink"><button form="marks">b</button></form></div></li>
      <meta http-equiv="refresh" content="0;url=https://e.example"><p style="x" class="y" id="z"
      onclick="s()">text</p><a href="javascript:s()">a</a><a href="/settings">b</a><img src="/x">`;
    lab.riverWomp.posts.set(post.id, {
      ...lab.riverWomp.posts.get(post.id)!,
      title: '<b>title</b>',
      author: '<i>author</i>',
      contentHtml: hostile,
    });
    await lab.sync();
    const response = await app.request(`/posts/${lab.idOf('x')}`, {
      headers: { 'x-person': 'ada' },
    });
    const body = await response.text();
    const content = /<div class="content"[^>]*>([\s\S]*)<\/div>/.exec(body)![1]!;
    const tags = [...content.matchAll(/<[^>]+>/g)].map(([tag]) => tag);
    assert.deepEqual(tags, [
      ...['<p>', '</p>', '<a target="_blank" rel="noopener noreferrer">', '</a>', '<a>', '</a>'],
      '<img alt="" loading="lazy" referrerpolicy="no-referrer" />',
    ]);
    assert.doesNotMatch(body, /<b>title|<i>author/);
    const csp = response.headers.get('content-security-policy')!;
    for (const rule of ["default-src 'none'", "script-src 'self'", 'trusted-types reader']) {
      assert.ok(csp.split('; ').includes(rule), rule);
    }
  });
});
