import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { Lab, Laptop, SITE_FILES } from './lab.ts';

const SETTINGS = { title: 'Ada', timezone: 'America/Chicago', extra: { kept: true } };
const CONFIG = {
  build: 'mkdir -p _site && cat content/posts/*.md > _site/index.html',
  output: '_site',
  settings: 'content/_data/site.json',
  media: { folder: 'assets/img', address: '/assets/img/' },
  collections: {
    posts: { type: 'posts', folder: 'content/posts' },
    pages: { type: 'pages', folder: 'content/pages' },
  },
};
const SITE = '/sites/blog';
const POSTS = `${SITE}/collections/posts`;
const HELLO = '---\ntitle: Hello\ndate: 2026-09-01T09:00:00-05:00\nmine: 1 # stays\n---\n\nText\n';
const PIXEL = Buffer.from('89504e470d0a1a0a', 'hex');

let lab: Lab;
let laptop: Laptop;

before(async () => {
  lab = await Lab.start();
  laptop = new Laptop(`${lab.root}/ada`, {
    ...SITE_FILES,
    'wompland.json': JSON.stringify(CONFIG),
    'content/_data/site.json': JSON.stringify(SETTINGS),
    'content/posts/2026-09-01-hello.md': HELLO,
    'content/pages/about.md': '---\ntitle: About\n---\nMe\n',
  });
  await lab.add(laptop);
});
after(() => lab.stop());

const pageAt = async (path: string) => (await lab.open(path)).text();
const versionOn = (page: string) => /name="version"\s+value="([^"]*)"/.exec(page)?.[1] ?? '';
/** Adds a post, and gives its file. */
const add = async (fields: Record<string, string>) => {
  const answer = await lab.submit(`${POSTS}/new`, { body: '', status: 'published', ...fields });
  const [, name = ''] = /entries\/(.+)$/.exec(answer.headers.get('location') ?? '') ?? [];
  if (name === '') assert.fail(await answer.text());
  await lab.settled();
  return { name, text: lab.read(`content/posts/${name}.md`) };
};
const upload = async (files: Record<string, Uint8Array>) => {
  const form = new FormData();
  for (const [name, content] of Object.entries(files)) {
    form.append('file', new File([Buffer.from(content)], name));
  }
  return lab.visit('https://site.example/sites/blog/media', {
    method: 'POST',
    headers: {
      'x-person': 'ada',
      origin: 'https://site.example',
      accept: 'application/json',
    },
    body: form,
  });
};

describe('a post', () => {
  it('can be a note, whose file is named after its day and its first words', async () => {
    const { name, text } = await add({ kind: 'note', body: 'The sea is calm today, and so am I' });
    assert.match(name, /^\d{4}-\d\d-\d\d-the-sea-is-calm-today-and$/);
    assert.match(
      text,
      /^---\ndate: '?\d{4}-[^\n]+Z'?\n---\n\nThe sea is calm today, and so am I\n$/,
    );
  });

  for (const [kind, relation] of [
    ['bookmark', 'bookmark-of'],
    ['repost', 'repost-of'],
    ['like', 'like-of'],
    ['reply', 'in-reply-to'],
  ] as const) {
    it(`can be a ${kind}, with the page that it is about`, async () => {
      const cite = { 'cite-url': 'https://sea.example/', 'cite-name': 'Sea', 'cite-author': 'Bo' };
      const { text } = await add({ kind, ...cite });
      const written = `${relation}:\n  url: https://sea.example/\n  name: Sea\n  author: Bo\n`;
      assert.ok(text.includes(written), text);
    });
  }

  it('can answer an invitation', async () => {
    const { text } = await add({ kind: 'rsvp', 'cite-url': 'https://a.example/', rsvp: 'maybe' });
    assert.match(text, /\nrsvp: maybe\n/);
  });

  it('can have pictures', async () => {
    const photo = { 'photo-url': '/assets/img/a.jpg', 'photo-alt': 'A cat' };
    const { text } = await add({ kind: 'photo', ...photo });
    assert.match(text, /photo:\n\s+- url: \/assets\/img\/a\.jpg\n\s+alt: A cat\n/);
  });

  it('is refused when its page has no address, and stays on the page', async () => {
    const sent = { kind: 'like', body: 'Because', 'cite-url': 'javascript:alert(1)' };
    const answer = await lab.submit(`${POSTS}/new`, sent);
    assert.equal(answer.status, 409);
    assert.match(await answer.text(), /A Like needs the address[\s\S]*Because<\/textarea>/);
  });

  it('keeps what the form does not have when it becomes another kind', async () => {
    const path = `${POSTS}/entries/2026-09-01-hello`;
    const version = versionOn(await pageAt(path));
    const cite = { kind: 'bookmark', 'cite-url': 'https://sea.example/' };
    await lab.submit(path, { version, body: '\nText\n', 'field-title': 'Hello', ...cite });
    await lab.settled();
    const text = lab.read('content/posts/2026-09-01-hello.md');
    assert.match(text, /mine: 1 # stays\n/);
    assert.match(text, /date: 2026-09-01T09:00:00-05:00\n/);
    assert.match(text, /bookmark-of: https:\/\/sea\.example\/\n/);
  });

  it('can be a draft first', async () => {
    const { name, text } = await add({ kind: 'note', body: 'Not yet', status: 'draft' });
    assert.match(text, /\ndraft: true\n/);
    const path = `${POSTS}/entries/${name}`;
    const version = versionOn(await pageAt(path));
    await lab.submit(path, { version, kind: 'note', body: 'Now', status: 'published' });
    await lab.settled();
    assert.doesNotMatch(lab.read(`content/posts/${name}.md`), /draft/);
  });

  it('goes to the trash, and comes back', async () => {
    const { name } = await add({ kind: 'note', body: 'Oops' });
    const list = `${POSTS}?view=trash`;
    const version = versionOn(await pageAt(`${POSTS}/entries/${name}`));
    await lab.submit(`${POSTS}/entries/${name}/delete`, { version });
    await lab.settled();
    assert.match(lab.read(`content/_trash/posts/${name}.md`), /Oops/);
    assert.match(await pageAt(list), /Oops/);
    await lab.submit(`${POSTS}/trash/${name}/restore`, { version });
    await lab.settled();
    assert.match(lab.read(`content/posts/${name}.md`), /Oops/);
  });

  it('is published when its date comes', async () => {
    const date = new Date(Date.now() + 86_400_000).toISOString().slice(0, 16);
    await add({ kind: 'note', body: 'Tomorrow', 'field-date': date });
    const { savedAt } = lab.site();
    await lab.schedule.publishDue();
    assert.equal(lab.site().savedAt, savedAt);
    await lab.schedule.publishDue(Date.now() + 3 * 86_400_000);
    assert.notEqual(lab.site().savedAt, savedAt);
    await lab.settled();
  });
});

describe('a cited page', () => {
  it('fills in what it says about itself', async () => {
    const page = '<title>The &amp; sea</title><meta property="og:site_name" content="Waves">';
    lab.fetchPage = () =>
      Promise.resolve(new Response(page, { headers: { 'content-type': 'text/html' } }));
    const answer = await lab.submit(`${SITE}/cite`, { url: 'https://sea.example/' });
    const { name, site } = (await answer.json()) as Record<string, string>;
    assert.deepEqual({ name, site }, { name: 'The & sea', site: 'Waves' });
  });
});

describe('the media of a site', () => {
  it('takes photos together, into the folder that the config names', async () => {
    const answer = await upload({ 'My Cat.JPG': PIXEL, 'my-cat.jpg': PIXEL });
    const month = new Date().toISOString().slice(0, 7).replace('-', '/');
    const added = (await answer.json()) as { address: string }[];
    assert.deepEqual(
      added.map(({ address }) => address),
      [`/assets/img/${month}/my-cat.jpg`, `/assets/img/${month}/my-cat-2.jpg`],
    );
    // The page does not wait for the build that this started.
    assert.match(await pageAt(`${SITE}/media`), /my-cat-2\.jpg/);
    await lab.settled();
    const file = await lab.open(`${SITE}/media/files/${month}/my-cat.jpg`);
    assert.equal(file.headers.get('content-type'), 'image/jpeg');
    assert.match(file.headers.get('content-security-policy') ?? '', /sandbox/);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), PIXEL);
  });

  it('refuses what is no picture or document, and what is outside its folder', async () => {
    assert.equal((await upload({ 'page.html': PIXEL })).status, 409);
    const outside = await lab.open(`${SITE}/media/files/..%2F..%2Fwompland.json`);
    assert.equal(outside.status, 404);
  });

  it('is only for the owner', async () => {
    assert.equal((await lab.open(`${SITE}/media`, 'eve')).status, 404);
  });
});

describe('the settings', () => {
  it('of the site keep what the form does not have', async () => {
    const path = `${SITE}/settings/site`;
    const version = versionOn(await pageAt(path));
    await lab.submit(path, { version, 'set-title': 'Ada writes' });
    await lab.settled();
    const saved = JSON.parse(lab.read('content/_data/site.json')) as typeof SETTINGS;
    assert.equal(saved.title, 'Ada writes');
    assert.deepEqual(saved.extra, { kept: true });
  });

  it('add a collection, which is then in the menu', async () => {
    const path = `${SITE}/settings/content/new-collection`;
    const version = versionOn(await pageAt(path));
    const fields = { 'field.name': 'title', 'field.type': 'text' };
    const sent = { version, type: 'custom', label: 'Recipes', folder: 'recipes', ...fields };
    assert.equal((await lab.submit(path, sent)).status, 303);
    await lab.settled();
    assert.match(await pageAt(SITE), /collections\/recipes"/);
  });

  it('refuse a config that does not work, and keep the text', async () => {
    const version = versionOn(await pageAt(`${SITE}/settings/content`));
    const text = '{"output": "../../data"}';
    const answer = await lab.submit(`${SITE}/settings/content/text`, { version, text });
    assert.equal(answer.status, 409);
    assert.match(await answer.text(), /\.\.\/\.\.\/data/);
    assert.match(lab.read('wompland.json'), /content\/posts/);
  });
});

describe('the page with the editor', () => {
  it('allows only its own scripts, and the styles with its number', async () => {
    const answer = await lab.open(`${POSTS}/new`);
    const policy = answer.headers.get('content-security-policy') ?? '';
    const [, nonce = ''] = /style-src 'self' 'nonce-([^']+)'/.exec(policy) ?? [];
    assert.ok((await answer.text()).includes(nonce) && nonce !== '');
    assert.doesNotMatch(policy, /unsafe/);
  });
});
