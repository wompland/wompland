import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';

import { BLOG, hiddenOn, Lab, Laptop, SITE_FILES, siteName } from './lab.ts';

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
    'assets/img/Old Boat & Sea (1).jpg': 'x',
    'assets/img/old.pdf': 'x',
  });
  await lab.add(laptop);
});
after(() => lab.stop());

const pageAt = async (path: string) => (await lab.open(path)).text();
const POST = (name: string) => `content/posts/${name}.md`;
/** Changes a post on its page as a person does, and gives its file, or the answer when it is refused. */
const change = async (name: string, fields: Record<string, string>) => {
  const path = `${POSTS}/entries/${name}`;
  const answer = await lab.submit(path, { ...hiddenOn(await pageAt(path)), ...fields });
  if (answer.status !== 303) return { status: answer.status, text: await answer.text() };
  await lab.settled();
  return { status: answer.status, text: lab.read(POST(name)) };
};
/** Adds a post, and gives its file. */
const add = async (fields: Record<string, string>) => {
  const answer = await lab.submit(`${POSTS}/new`, { body: '', status: 'published', ...fields });
  const [, name = ''] = /entries\/(.+)$/.exec(answer.headers.get('location') ?? '') ?? [];
  if (name === '') assert.fail(await answer.text());
  await lab.settled();
  return { name, text: lab.read(`content/posts/${name}.md`) };
};
const encoded = async (form: FormData) => {
  const answer = new Response(form);
  const type = answer.headers.get('content-type') ?? '';
  const body = await answer.arrayBuffer();
  const about = { 'content-type': type, 'content-length': String(body.byteLength) };
  const asked = { 'x-person': 'ada', origin: 'https://site.example', accept: 'application/json' };
  return { headers: { ...about, ...asked }, body };
};
const upload = async (files: Record<string, Uint8Array>) => {
  const form = new FormData();
  for (const [name, content] of Object.entries(files)) {
    form.append('file', new File([Buffer.from(content)], name));
  }
  // As a browser, which says how long it is.
  const { headers, body } = await encoded(form);
  return lab.visit(`https://site.example${SITE}/media`, { method: 'POST', headers, body });
};

describe('a post', () => {
  it('can be a note, whose file is named after its day and its first words', async () => {
    const { name, text } = await add({ kind: 'note', body: 'The sea is calm today, and so am I' });
    assert.match(name, /^\d{4}-\d\d-\d\d-the-sea-is-calm-today-and$/);
    assert.match(
      text,
      /^---\ndate: '?\d{4}-[^\n]+Z'?\npermalink: \/\d{4}\/\d\d\/the-sea-is-calm-today-and\/\n---\n\nThe sea is calm today, and so am I\n$/,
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
    const cite = { kind: 'bookmark', 'cite-url': 'https://sea.example/' };
    const fields = { body: '\nText\n', 'field-title': 'Hello', ...cite };
    const { text } = await change('2026-09-01-hello', fields);
    assert.match(text, /mine: 1 # stays\n/);
    assert.match(text, /date: 2026-09-01T09:00:00-05:00\n/);
    assert.match(text, /bookmark-of: https:\/\/sea\.example\/\n/);
  });

  it('can be a draft first', async () => {
    const { name, text } = await add({ kind: 'note', body: 'Not yet', status: 'draft' });
    assert.match(text, /\ndraft: true\n/);
    assert.doesNotMatch(text, /permalink/);
    const now = await change(name, { kind: 'note', body: 'Now', status: 'published' });
    assert.doesNotMatch(now.text, /draft/);
    assert.match(now.text, /permalink: /);
  });

  it('keeps its date and its address when its title changes', async () => {
    const name = '2026-08-02-old';
    lab.write({ [POST(name)]: '---\ntitle: Old\n---\n\nText\n' });
    const fields = { kind: 'article', 'field-title': 'New', body: 'Text', status: 'published' };
    const { text } = await change(name, fields);
    assert.equal(text, '---\ntitle: New\npermalink: /2026/08/old/\n---\n\nText\n');
  });

  it('gets an address of its own', async () => {
    const texts = [];
    for (const body of ['Same words', 'Same words']) {
      texts.push((await add({ kind: 'note', body })).text);
    }
    assert.match(texts[0] ?? '', /\/same-words\/\n/);
    assert.match(texts[1] ?? '', /\/same-words-2\/\n/);
    const [, taken = ''] = /permalink: (.+)/.exec(texts[0] ?? '') ?? [];
    const fields = { kind: 'note', body: 'x', status: 'published', 'field-permalink': taken };
    const answer = await lab.submit(`${POSTS}/new`, fields);
    assert.equal(answer.status, 409);
    assert.match(await answer.text(), /already has the address/);
  });

  it('gets an address of its own when another one is saved at the same time', async () => {
    const twins = ['one', 'two', 'three'].map((body) =>
      add({ kind: 'article', 'field-title': 'Twins', body }),
    );
    const addresses = (await Promise.all(twins)).map(({ text }) => /permalink: .+/.exec(text)?.[0]);
    assert.equal(new Set(addresses).size, 3, String(addresses));
  });

  it('does not wait for the slow connection of another one', async () => {
    const type = 'application/x-www-form-urlencoded';
    let stop = () => {};
    const body = new ReadableStream({ start: (sent) => (stop = () => sent.close()) });
    const slow = lab.visit(`https://site.example${POSTS}/new`, {
      method: 'POST',
      headers: {
        'x-person': 'ada',
        origin: 'https://site.example',
        'content-type': type,
        'content-length': '100',
      },
      body,
      duplex: 'half',
    });
    await add({ kind: 'note', body: 'Faster' });
    stop();
    await slow;
  });

  it('is found by any of its tags, and offers them to others, most used first', async () => {
    await add({ kind: 'note', body: 'A tagged boat', 'field-tags': 'rare-tag, usual-tag' });
    await add({ kind: 'note', body: 'A tagged pier', 'field-tags': 'usual-tag' });
    assert.match(await pageAt(`${POSTS}?tag=usual-tag`), /A tagged boat/);
    const [, known = ''] =
      /<datalist id="known-tags">([\s\S]*?)<\/datalist>/.exec(await pageAt(`${POSTS}/new`)) ?? [];
    const places = ['usual-tag', 'rare-tag'].map((tag) => known.indexOf(`"${tag}"`));
    assert.ok(places[0]! >= 0 && places[0]! < places[1]!, known);
  });

  it('that nobody can read does not hide the others', async () => {
    const deep = POST('2026-09-02-deep');
    lab.write({ [deep]: `---\na: [${'a: '.repeat(5000)}]\n---\nx\n` });
    const list = await pageAt(POSTS);
    rmSync(`${lab.folders.workspace(siteName('blog'))}/${deep}`);
    assert.match(list, /too many values in each other/);
    assert.match(list, /2026-09-01-hello/);
  });

  it('keeps the name that the person chose for a draft, below its month', async () => {
    const draft = { kind: 'article', body: 'x', 'field-title': 'Sailing', slug: 'my-sail' };
    const { text } = await add({ ...draft, status: 'draft' });
    assert.match(text, /permalink: \/\d{4}\/\d\d\/my-sail\/\n/);
  });

  it('waits for a build, also after a restart', async () => {
    await lab.restart();
    lab.publisher.publish(BLOG);
    const { text } = await add({ kind: 'note', body: 'While it builds' });
    assert.match(text, /While it builds/);
  });

  it('gets the address of its last title, and not of a page', async () => {
    const draft = { kind: 'article', body: 'x', status: 'draft' };
    const { name } = await add({ ...draft, 'field-title': 'Untitled ideas' });
    const fields = { kind: 'article', body: 'x', 'field-title': 'How to sail' };
    const { text } = await change(name, { ...fields, status: 'published' });
    assert.match(text, /permalink: \/\d{4}\/\d\d\/how-to-sail\/\n/);
    const like = { kind: 'note', body: 'x', status: 'published', 'field-permalink': 'about' };
    assert.equal((await lab.submit(`${POSTS}/new`, like)).status, 409);
  });

  it('keeps its address while it is a draft again', async () => {
    const name = '2026-08-03-file';
    lab.write({ [POST(name)]: '---\ntitle: Seen\n---\n\nText\n' });
    const fields = { kind: 'article', 'field-title': 'Seen', body: 'Text' };
    const draft = await change(name, { ...fields, status: 'draft' });
    assert.match(draft.text, /permalink: \/2026\/08\/seen\/\n/);
  });

  it('keeps what someone else changed in the meantime', async () => {
    const name = '2026-08-04-both';
    const file = (alt: string) => `---\nphoto:\n  - url: /a.jpg\n    alt: ${alt}\n---\n\nText\n`;
    lab.write({ [POST(name)]: file('Old') });
    const path = `${POSTS}/entries/${name}`;
    const photo = { 'photo-url': '/a.jpg', 'photo-alt': 'Old' };
    const form = { ...hiddenOn(await pageAt(path)), kind: 'photo', body: 'Text', ...photo };
    lab.write({ [POST(name)]: file('New') });
    const answer = await lab.submit(path, { ...form, 'field-tags': 'x' });
    assert.equal(answer.status, 409);
    const page = await answer.text();
    assert.match(page, /value="New"/);
    assert.match(page, /name="field-tags"\s+value="x"/);
  });

  it('stays the same when a person saves it without a change', async () => {
    const files = {
      '2026-07-01-rsvp':
        '---\nin-reply-to: https://a.example/\nrsvp: tentative\ndraft: false\n---\n\nText\n',
      '2026-07-02-photo': '---\nphoto:\n  - url: /a.jpg\n    alt: A\n    width: 4\n---\n\nText\n',
      '2026-07-03-repost':
        '---\nrepost-of:\n  url: https://a.example/\n  author: [Bo, Cy]\n---\n\nText\n',
    };
    const sent: Record<keyof typeof files, Record<string, string>> = {
      '2026-07-01-rsvp': { kind: 'reply', 'cite-url': 'https://a.example/' },
      '2026-07-02-photo': { kind: 'photo', 'photo-url': '/a.jpg', 'photo-alt': 'A' },
      '2026-07-03-repost': { kind: 'repost', 'cite-url': 'https://a.example/' },
    };
    for (const [name, file] of Object.entries(files)) {
      lab.write({ [POST(name)]: file });
      const page = await pageAt(`${POSTS}/entries/${name}`);
      const [, kind = ''] = /value="(\w+)"\s+checked/.exec(page) ?? [];
      const fields = { ...sent[name as keyof typeof files], kind, status: 'published' };
      assert.equal((await change(name, { ...fields, body: 'Text' })).text, file);
    }
    const name = '2026-07-02-photo';
    const photo = { kind: 'photo', 'photo-url': '/a.jpg', 'photo-alt': 'A cat', body: 'Text' };
    assert.match(
      (await change(name, photo)).text,
      /alt: A cat[\s\S]*width: '?4|width: '?4[\s\S]*A cat/,
    );
    const repost = '2026-07-03-repost';
    const cite = { kind: 'repost', 'cite-url': 'https://a.example/', 'cite-name': 'Sea' };
    assert.match((await change(repost, { ...cite, body: 'Text' })).text, /Bo[\s\S]*Cy/);
  });

  it('goes to the trash, and comes back', async () => {
    const { name } = await add({ kind: 'note', body: 'Oops' });
    const list = `${POSTS}?view=trash`;
    const { version } = hiddenOn(await pageAt(`${POSTS}/entries/${name}`));
    await lab.submit(`${POSTS}/entries/${name}/delete`, { version });
    await lab.settled();
    assert.match(lab.read(`content/_trash/posts/${name}.md`), /Oops/);
    assert.match(await pageAt(list), /Oops/);
    const other = await add({ kind: 'note', body: 'Oops' });
    const refused = await lab.submit(`${POSTS}/trash/${name}/restore`, { version });
    assert.match(await refused.text(), /already has the address/);
    const newer = hiddenOn(await pageAt(`${POSTS}/entries/${other.name}`));
    await lab.submit(`${POSTS}/entries/${other.name}/delete`, { version: newer.version });
    await lab.settled();
    await lab.submit(`${POSTS}/trash/${name}/restore`, { version });
    await lab.settled();
    assert.match(lab.read(`content/posts/${name}.md`), /Oops/);
  });

  it('leaves the trash for good after a question, also with a mistake in it', async () => {
    const name = '2026-07-04-broken';
    const path = `content/_trash/posts/${name}.md`;
    lab.write({ [path]: '---\ntitle: [\n---\nOops\n' });
    const address = `${POSTS}/trash/${name}/delete`;
    const question = await pageAt(address);
    assert.match(question, /Delete this entry\?[\s\S]*2026-07-04-broken/);
    assert.match(lab.read(path), /Oops/);
    await lab.submit(address, { version: hiddenOn(question).version });
    await lab.settled();
    assert.throws(() => lab.read(path), /ENOENT/);
    assert.equal((await lab.open(address)).status, 404);
  });

  it('is published when its date comes', async () => {
    const date = new Date(Date.now() + 86_400_000).toISOString().slice(0, 16);
    await add({ kind: 'note', body: 'Tomorrow', 'field-date': date });
    const { liveRelease } = lab.site();
    await lab.schedule.publishDue();
    await lab.settled();
    assert.equal(lab.site().liveRelease, liveRelease);
    await lab.schedule.publishDue(Date.now() + 3 * 86_400_000);
    await lab.settled();
    assert.notEqual(lab.site().liveRelease, liveRelease);
  });
});

describe('the schedule', () => {
  const inThreeDays = () => Date.now() + 3 * 86_400_000;

  it('publishes the posts of a site when another one cannot be read', async () => {
    // The sites are asked by name, so this one is before the blog.
    const other = siteName('a-broken-one');
    const folder = 'content/_data/site.json';
    const collections = { posts: { type: 'posts', folder } };
    const files = { ...SITE_FILES, 'content/_data/site.json': '{}' };
    const config = JSON.stringify({ build: 'npm run build', output: '_site', collections });
    await lab.add(new Laptop(`${lab.root}/bo`, { ...files, 'wompland.json': config }), other);
    const date = new Date(Date.now() + 86_400_000).toISOString().slice(0, 16);
    await add({ kind: 'note', body: 'Later', 'field-date': date });
    const { liveRelease } = lab.site();
    await lab.schedule.publishDue(inThreeDays());
    await lab.settled();
    assert.notEqual(lab.site().liveRelease, liveRelease);
  });

  it('leaves a site alone whose owner went back to an earlier release', async () => {
    const date = new Date(Date.now() + 86_400_000).toISOString().slice(0, 16);
    const { liveRelease: earlier } = lab.site();
    assert.ok(earlier);
    await add({ kind: 'note', body: 'After that', 'field-date': date });
    await lab.publisher.rollBack(BLOG, earlier);
    await lab.schedule.publishDue(inThreeDays());
    await lab.settled();
    assert.equal(lab.site().liveRelease, earlier);
  });
});

describe('the desk', () => {
  it('says that the site goes live when its entries cannot be read yet', async () => {
    await lab.restart();
    await lab.settled();
    // Reads the config, and no entry.
    await pageAt(`${SITE}/media`);
    lab.publisher.publish(siteName('blog'), 'Ada Lovelace');
    const answer = await lab.open(SITE);
    assert.equal(answer.status, 200);
    assert.match(await answer.text(), /Putting the site live/);
    await lab.settled();
  });

  it('opens the editor with what the person wrote, which is not saved yet', async () => {
    const text = 'https://sea.example/ Look';
    const answer = await lab.submit(`${POSTS}/compose`, { kind: 'bookmark', body: text });
    const page = await answer.text();
    assert.match(page, /data-unsaved/);
    assert.match(page, /name="cite-url"\s+value="https:\/\/sea\.example\/"/);
    assert.match(page, />\nLook<\/textarea>/);
    assert.doesNotMatch(await pageAt(`${POSTS}/new`), /data-unsaved/);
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
    const head = { method: 'HEAD', headers: { 'x-person': 'ada' } };
    const address = `https://site.example${SITE}/media/files/${month}/my-cat.jpg`;
    assert.equal((await lab.visit(address, head)).status, 200);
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

  it('refuses more than its memory can take', async () => {
    const many = Object.fromEntries(Array.from({ length: 60 }, (_, at) => [`${at}.png`, PIXEL]));
    assert.match(await (await upload(many)).text(), /50 files/);
    const { headers } = await encoded(new FormData());
    const form = 'application/x-www-form-urlencoded';
    for (const type of [`${form}; boundary=z`, `multipart/form-data; boundary=z, ${form}`]) {
      const sent = { method: 'POST', headers: { ...headers, 'content-type': type }, body: 'a&a' };
      const answer = await lab.visit(`https://site.example${SITE}/media`, sent);
      assert.match(await answer.text(), /no files in it/);
    }
    const unknown = await lab.submit(`${SITE}/media`, new FormData());
    assert.equal(unknown.status, 413);
    const answer = await upload({ 'large.jpg': Buffer.alloc(26 * 1024 * 1024) });
    assert.equal(answer.status, 413);
    assert.match(await answer.text(), /20 MB/);
  });

  it('can be searched by name and by type', async () => {
    await upload({ 'boat.jpg': PIXEL, 'boat trip.pdf': PIXEL });
    await lab.settled();
    const namesAt = async (query: string) =>
      [
        ...(await pageAt(`${SITE}/media?${query}`)).matchAll(/\/media\/about\/[^"]*\/([^"/]+)"/g),
      ].map(([, name]) => name);
    assert.deepEqual(await namesAt('q=BOAT'), ['boat.jpg', 'boat-trip.pdf']);
    assert.deepEqual(await namesAt('q=boat&view=others'), ['boat-trip.pdf']);
    assert.deepEqual(await namesAt('q=boat&view=pictures'), ['boat.jpg']);
    assert.deepEqual(await namesAt('q=nothing'), []);
    assert.match(await pageAt(`${SITE}/media?q=old+boat`), /Old%20Boat%20%26%20Sea%20\(1\)\.jpg/);
  });

  it('say which entries use a file', async () => {
    const [{ address, name }] = (await (await upload({ 'used.jpg': PIXEL })).json()) as [
      { address: string; name: string },
    ];
    await lab.settled();
    const about = `${SITE}/media/about/${name}`;
    assert.match(await pageAt(about), /No entry shows it/);
    const inText = await add({ body: `In the text ![](${address})`, date: '2026-09-02T09:00' });
    const asPhoto = await add({ kind: 'photo', 'photo-url': address, date: '2026-09-03T09:00' });
    const page = await pageAt(about);
    const [first, second] = [asPhoto, inText].map((one) => page.indexOf(`/entries/${one.name}"`));
    assert.ok(first! > 0 && first! < second!, 'the newest is first');
    assert.equal((await lab.open(about)).status, 200);
    assert.equal((await lab.open(about, 'eve')).status, 404);
    assert.equal((await lab.open(`${SITE}/media/about/none.jpg`)).status, 404);
  });

  it('find a use however a person or the editor wrote the address', async () => {
    const about = `${SITE}/media/about/Old%20Boat%20%26%20Sea%20(1).jpg`;
    const written = [
      '![](/assets/img/Old%20Boat%20%26%20Sea%20%281%29.jpg)',
      '![](/assets/img/Old%20Boat%20&%20Sea%20\\(1\\).jpg)',
      '![](</assets/img/Old Boat & Sea (1).jpg>)',
    ];
    for (const [at, body] of written.entries()) {
      const { name } = await add({ body: `Spelling ${at} ${body}` });
      assert.ok((await pageAt(about)).includes(`/entries/${name}"`), body);
    }
    const inKey = `${lab.root}/workspace/blog/content/pages/in-key.md`;
    writeFileSync(inKey, '---\nalts:\n  /assets/img/Old Boat & Sea (1).jpg: A boat\n---\n');
    const page = await pageAt(about);
    rmSync(inKey);
    assert.match(page, /entries\/in-key"/);
  });

  it('say so when an entry cannot be read to look for a file', async () => {
    const about = `${SITE}/media/about/old.pdf`;
    assert.match(await pageAt(about), /No entry shows it/);
    const broken = `${lab.root}/workspace/blog/content/pages/broken.md`;
    writeFileSync(broken, '---\na: [\n---\n![](/assets/img/old.pdf)\n');
    const page = await pageAt(about);
    rmSync(broken);
    assert.match(page, /Some entries cannot be read now/);
    assert.doesNotMatch(page, /No entry shows it/);
  });

  const rename = (name: string, to: string, person = 'ada') =>
    lab.submit(`${SITE}/media/rename`, { name, 'new-name': to }, { person });
  const added = async (file: string) => {
    const [first] = (await (await upload({ [file]: PIXEL })).json()) as {
      address: string;
      name: string;
    }[];
    await lab.settled();
    return first!;
  };

  it('get another name, also where the site shows them', async () => {
    const { address, name } = await added('dull.png');
    const folder = address.slice(0, -'dull.png'.length);
    const post = await add({ body: `Look ![](${address}) and https://a.example${address}` });
    const broken = 'content/pages/no-yaml.md';
    writeFileSync(`${lab.root}/workspace/blog/${broken}`, `---\na: [\n---\n${address}\n`);
    const settings = `${SITE}/settings/site`;
    const { version } = hiddenOn(await pageAt(settings));
    await lab.submit(settings, { version, 'set-icon': address });
    await lab.settled();

    const answer = await rename(name, 'Our Icon!.png');
    assert.equal(answer.status, 303);
    assert.ok(answer.headers.get('location')?.endsWith('/our-icon.png'));
    await lab.settled();

    const after = `${folder}our-icon.png`;
    assert.deepEqual(readFileSync(`${lab.root}/workspace/blog${after}`), PIXEL);
    assert.equal((await lab.open(`${SITE}/media/about/${name}`)).status, 404);
    const text = lab.read(POST(post.name));
    assert.ok(text.includes(`Look ![](${after}) and https://a.example${address}`), text);
    assert.equal(lab.read(broken), `---\na: [\n---\n${after}\n`);
    rmSync(`${lab.root}/workspace/blog/${broken}`);
    const { icon } = JSON.parse(lab.read('content/_data/site.json')) as { icon: string };
    assert.equal(icon, after);
  });

  it('keep their name when the new one is taken or empty, or when a post cannot be read', async () => {
    const { name } = await added('first.png');
    await added('second.png');
    const taken = await rename(name, 'second');
    assert.equal(taken.status, 409);
    assert.match(await taken.text(), /<details[^>]* open[\s\S]*already a file second\.png/);
    assert.match(await (await rename(name, '!')).text(), /needs a letter or a digit/);
    const unreadable = `${lab.root}/workspace/blog/content/pages/unreadable.md`;
    writeFileSync(unreadable, Buffer.from([0]));
    const refused = await (await rename(name, 'third')).text();
    rmSync(unreadable);
    assert.match(refused, /unreadable\.md is not text/);
    assert.equal((await lab.open(`${SITE}/media/about/${name}`)).status, 200);
  });

  it('is only for the owner', async () => {
    assert.equal((await rename('old.pdf', 'mine', 'eve')).status, 404);
    assert.equal((await lab.open(`${SITE}/media`, 'eve')).status, 404);
  });
});

describe('the settings', () => {
  it('of the site keep what the form does not have', async () => {
    const path = `${SITE}/settings/site`;
    const { version } = hiddenOn(await pageAt(path));
    await lab.submit(path, { version, 'set-title': 'Ada writes' });
    await lab.settled();
    const saved = JSON.parse(lab.read('content/_data/site.json')) as typeof SETTINGS;
    assert.equal(saved.title, 'Ada writes');
    assert.deepEqual(saved.extra, { kept: true });
  });

  it('of the site keep what the form cannot show', async () => {
    const path = `${SITE}/settings/site`;
    const settings = {
      title: 'Ada',
      tagline: { en: 'Hi' },
      icon: false,
      menus: {
        primary: [
          { label: 'A', url: '/a', new: true },
          { label: 'B', url: '/b' },
        ],
      },
    };
    lab.write({ 'content/_data/site.json': JSON.stringify(settings) });
    const page = await pageAt(path);
    assert.match(page, /that this page cannot show/);
    const form = new FormData();
    const links = 'set-menus.primary';
    const sent: [string, string][] = [
      ['version', hiddenOn(page).version],
      ['set-title', 'Ada'],
      ...['label', 'url', 'from'].map(
        (part, index) => [`${links}.${part}`, ['B', '/b', '1'][index]] as [string, string],
      ),
      ...['label', 'url', 'from'].map(
        (part, index) => [`${links}.${part}`, ['A!', '/a', '0'][index]] as [string, string],
      ),
    ];
    for (const [name, value] of sent) form.append(name, value);
    await lab.submit(path, form);
    await lab.settled();
    assert.deepEqual(JSON.parse(lab.read('content/_data/site.json')), {
      ...settings,
      menus: {
        primary: [
          { label: 'B', url: '/b' },
          { label: 'A!', url: '/a', new: true },
        ],
      },
    });
  });

  it('of the site are not replaced when they are no text', async () => {
    const before = lab.read('content/_data/site.json');
    lab.write({ 'content/_data/site.json': `{"a": "\0"}` });
    const path = `${SITE}/settings/site`;
    const page = await pageAt(path);
    assert.match(page, /is not text/);
    await lab.submit(path, { version: hiddenOn(page).version, 'set-title': 'x' });
    assert.match(lab.read('content/_data/site.json'), /\0/);
    lab.write({ 'content/_data/site.json': before });
  });

  it('add a collection, which is then in the menu', async () => {
    const path = `${SITE}/settings/content/new-collection`;
    const { version } = hiddenOn(await pageAt(path));
    const options = { 'field.options': 'Fast, and easy\r\nSlow' };
    const fields = { 'field.name': 'effort', 'field.type': 'choice', ...options };
    const sent = { version, type: 'custom', label: 'Recipes', folder: 'recipes', ...fields };
    assert.equal((await lab.submit(path, sent)).status, 303);
    await lab.settled();
    assert.match(await pageAt(SITE), /collections\/recipes"/);
    assert.match(lab.read('wompland.json'), /\[\s*"Fast, and easy",\s*"Slow"\s*\]/);
  });

  it('refuse a config that does not work, and keep the text', async () => {
    const { version } = hiddenOn(await pageAt(`${SITE}/settings/content`));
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
