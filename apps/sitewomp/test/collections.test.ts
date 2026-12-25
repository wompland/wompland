import assert from 'node:assert/strict';
import { existsSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { BLOG, hiddenOn, Lab, Laptop, SITE_FILES, until } from './lab.ts';

const CONFIG = {
  build: 'mkdir -p _site && cat story/*.md > _site/index.html',
  output: '_site',
  collections: { stories: { folder: 'story', fields: { title: 'text' } } },
};
const DREAMS =
  '---\nlayout:  story.njk\ntitle: What do you dream of? # asked in May\n---\n\nThe sea.\n';
const STORIES = '/sites/blog/collections/stories';
const ENTRY = `${STORIES}/entries/dreams`;

let lab: Lab;
let laptop: Laptop;

before(async () => {
  lab = await Lab.start();
  laptop = new Laptop(join(lab.root, 'ada'), {
    ...SITE_FILES,
    'wompland.json': JSON.stringify(CONFIG),
    'story/dreams.md': DREAMS,
    'story/bosses.md': '---\ntitle: You & your bosses\n---\nThey were kind.\n',
    'story/notes.txt': 'Not an entry',
    'story/.hidden.md': 'Not an entry',
    'story/old/first.md': 'Not an entry',
  });
  await lab.add(laptop);
});
after(() => lab.stop());

const pageAt = async (path: string) => (await lab.open(path)).text();
/** What the browser sends after a person opened the entry and changed something. */
const formOf = async (path: string, changes: Record<string, string>) => {
  const page = await pageAt(path);
  const [, title = ''] = /name="field-title"[^>]*>\n([^<]*)<\/textarea>/.exec(page) ?? [];
  const [, body = ''] = /name="body"[^>]*>\n([^<]*)<\/textarea>/.exec(page) ?? [];
  return { ...hiddenOn(page), 'field-title': title, body, ...changes };
};

describe('a collection', () => {
  it('is on the page of its site, and lists its entries by title', async () => {
    assert.match(await pageAt('/sites/blog'), new RegExp(`href="${STORIES}"[\\s>]+Stories`));
    const titles = [...(await pageAt(STORIES)).matchAll(/entries\/([\w-]+)"[\s>]*([^<]+)/g)];
    assert.deepEqual(
      titles.map(([, name, title]) => [name, title]),
      [
        ['dreams', 'What do you dream of?'],
        ['bosses', 'You &amp; your bosses'],
      ],
    );
  });

  it('is only for the owner of the site, and only when the config names it', async () => {
    for (const path of [STORIES, `${STORIES}/new`, ENTRY]) {
      assert.equal((await lab.open(path, 'eve')).status, 404);
    }
    for (const path of [`${STORIES}/new`, ENTRY, `${ENTRY}/delete`]) {
      assert.equal((await lab.submit(path, {}, { person: 'eve' })).status, 404);
    }
    for (const name of ['posts', 'constructor', '__proto__']) {
      assert.equal((await lab.open(`/sites/blog/collections/${name}`)).status, 404);
    }
  });

  it('has nothing from outside of its folder', async () => {
    lab.write({ 'secret.md': 'secret' });
    symlinkSync('../secret.md', join(lab.folders.workspace(BLOG), 'story/link.md'));
    assert.doesNotMatch(await pageAt(STORIES), /entries\/link/);
    for (const name of ['..%2Fsecret', 'old%2Ffirst', 'link', 'nothing', '%00']) {
      const answer = await lab.open(`${STORIES}/entries/${name}`);
      assert.notEqual(answer.status, 200);
      assert.doesNotMatch(await answer.text(), />\s*secret\s*</);
    }
  });
});

describe('an entry', () => {
  it('is live after a save, which changes nothing else in its file', async () => {
    const form = await formOf(ENTRY, { body: 'The sea.\r\n\r\nAnd boats.' });
    const answer = await lab.submit(ENTRY, form);
    assert.equal(answer.headers.get('location'), ENTRY);
    await lab.settled();
    assert.equal(lab.read('story/dreams.md'), DREAMS.replace('sea.', 'sea.\n\nAnd boats.'));
    assert.match(await lab.page(), /boats/);
    assert.match(await pageAt(ENTRY), /The sea\.\n\nAnd boats\.<\/textarea>/);
    await until('it is pushed', () => laptop.log('%an')[0] === 'ada Lovelace');
  });

  it('says that it goes live until it is', async () => {
    await lab.submit(ENTRY, await formOf(ENTRY, { 'field-title': 'Dreams' }));
    assert.match(await pageAt(ENTRY), /data-state="busy"[\s\S]*Going live…/);
    await lab.settled();
    assert.match(await pageAt(ENTRY), /data-state="live"[\s\S]*Live in \d+\.\d seconds/);
  });

  it('is not built again when nothing changed', async () => {
    const { savedAt } = lab.site();
    await lab.submit(ENTRY, await formOf(ENTRY, {}));
    assert.equal(lab.site().savedAt, savedAt);
  });

  it('keeps what a person wrote when it changed in the meantime', async () => {
    const form = await formOf(ENTRY, { body: 'Mine' });
    lab.write({ 'story/dreams.md': '---\ntitle: Theirs\nnew: 1\n---\nOther words\n' });
    const answer = await lab.submit(ENTRY, form);
    assert.equal(answer.status, 409);
    const page = await answer.text();
    assert.match(page, /Other words[\s\S]*Mine<\/textarea>/);
    assert.match(lab.read('story/dreams.md'), /Other words/);
    assert.match(page, /data-unsaved/);
    const [, title = ''] = /name="field-title"[^>]*>\n([^<]*)</.exec(page) ?? [];
    await lab.submit(ENTRY, { ...form, ...hiddenOn(page), 'field-title': title });
    await lab.settled();
    assert.equal(lab.read('story/dreams.md'), '---\ntitle: Theirs\nnew: 1\n---\nMine\n');
  });

  it('can be new, in a file that is named after its title', async () => {
    const answer = await lab.submit(`${STORIES}/new`, {
      'field-title': '  What’s your\n Café? ',
      body: 'Bonnie’s',
    });
    assert.equal(answer.headers.get('location'), `${STORIES}/entries/whats-your-cafe`);
    await lab.settled();
    assert.equal(
      lab.read('story/whats-your-cafe.md'),
      '---\ntitle: What’s your Café?\n---\n\nBonnie’s\n',
    );
  });

  it('gets a file name that a disk can hold', async () => {
    const answer = await lab.submit(`${STORIES}/new`, {
      'field-title': '𠮷'.repeat(200),
      body: '',
    });
    const [, name = ''] = /entries\/(.+)$/.exec(answer.headers.get('location') ?? '') ?? [];
    assert.match(decodeURIComponent(name), /^𠮷+$/u);
    assert.ok(Buffer.byteLength(`${decodeURIComponent(name)}.md`) <= 255);
    await lab.settled();
  });

  it('is not made without a title, or over another one', async () => {
    for (const title of ['', '?!', 'Bosses']) {
      const form = { 'field-title': title, body: 'My words' };
      const answer = await lab.submit(`${STORIES}/new`, form);
      assert.equal(answer.status, 409);
      assert.match(await answer.text(), /My words<\/textarea>/);
    }
    assert.match(lab.read('story/bosses.md'), /They were kind/);
  });

  it('can be deleted, but only as the person saw it', async () => {
    const path = `${STORIES}/entries/whats-your-cafe`;
    assert.equal((await lab.submit(`${path}/delete`, { version: 'old' })).status, 409);
    const { version } = await formOf(path, {});
    assert.equal(
      (await lab.submit(`${path}/delete`, { version })).headers.get('location'),
      STORIES,
    );
    await lab.settled();
    assert.equal(existsSync(join(lab.folders.workspace(BLOG), 'story/whats-your-cafe.md')), false);
    assert.equal((await lab.open(path)).status, 404);
    // A change to what is gone loses no words.
    const answer = await lab.submit(path, { version, 'field-title': 'x', body: 'My words' });
    assert.match(await answer.text(), /My words<\/textarea>/);
  });

  it('shows its text as text', async () => {
    lab.write({ 'story/code.md': "---\ntitle: '\"><b>'\n---\n</textarea><script>\n" });
    const page = await pageAt(`${STORIES}/entries/code`);
    assert.match(page, /name="field-title"[^>]*>\n&quot;&gt;&lt;b&gt;<\/textarea>/);
    assert.match(page, /&lt;\/textarea&gt;&lt;script&gt;<\/textarea>/);
  });

  it('with something in a field that the form cannot show opens, and says so', async () => {
    lab.write({ 'story/odd.md': '---\ntitle: [a, b]\n---\n' });
    const answer = await lab.open(`${STORIES}/entries/odd`);
    assert.equal(answer.status, 200);
    assert.match(await answer.text(), /has something in the file that cannot be changed here/);
  });

  it('keeps a field that the form did not have', async () => {
    const file = '---\ntitle: Old\nplace: Rome\n---\nText\n';
    lab.write({ 'story/form.md': file });
    const path = `${STORIES}/entries/form`;
    const form = await formOf(path, { body: 'New text' });
    const fields = { title: 'text', place: 'text' };
    const collections = { stories: { folder: 'story', fields } };
    lab.write({ 'wompland.json': JSON.stringify({ ...CONFIG, collections }) });
    await lab.submit(path, form);
    await lab.settled();
    assert.equal(lab.read('story/form.md'), file.replace('Text', 'New text'));
    lab.write({ 'wompland.json': JSON.stringify(CONFIG) });
  });

  it('keeps a line at its start that would open front matter', async () => {
    lab.write({ 'story/plain.md': 'Text\n' });
    const path = `${STORIES}/entries/plain`;
    await lab.submit(path, await formOf(path, { body: '---\ntitle: no\n---\n' }));
    await lab.settled();
    assert.match(await pageAt(path), /name="body"[^>]*>\n\s*---\ntitle: no\n---/);
  });

  it('is saved once when the person taps twice', async () => {
    const add = { 'field-title': 'Twice', body: 'Text' };
    const change = await formOf(ENTRY, { body: 'Tapped twice' });
    for (const [path, form] of [
      [`${STORIES}/new`, add],
      [ENTRY, change],
    ] as const) {
      const answers = await Promise.all([lab.submit(path, form), lab.submit(path, form)]);
      assert.deepEqual(
        answers.map(({ status }) => status),
        [303, 303],
      );
      await lab.settled();
    }
  });

  it('shows what the person wrote when the config broke in the meantime', async () => {
    const form = await formOf(ENTRY, { 'field-title': 'My title', body: 'My words' });
    lab.write({ 'wompland.json': '{' });
    const answer = await lab.submit(ENTRY, form);
    assert.equal(answer.status, 409);
    assert.match(await answer.text(), /My title[\s\S]*My words/);
    lab.write({ 'wompland.json': JSON.stringify(CONFIG) });
  });

  it('can be as long as a file here can be', async () => {
    const body = 'é'.repeat(120_000);
    await lab.submit(ENTRY, await formOf(ENTRY, { body }));
    await lab.settled();
    assert.ok(lab.read('story/dreams.md').includes(body));
    const answer = await lab.submit(ENTRY, await formOf(ENTRY, { body: 'x'.repeat(300_000) }));
    assert.equal(answer.status, 409);
  });
});

describe('a site', () => {
  it('says what is wrong with a folder that it cannot read', async () => {
    const collections = { stories: { folder: 'story/notes.txt', fields: { title: 'text' } } };
    lab.write({ 'wompland.json': JSON.stringify({ ...CONFIG, collections }) });
    for (const path of ['/sites/blog', STORIES]) {
      const answer = await lab.open(path);
      assert.equal(answer.status, 409);
      assert.match(await answer.text(), /notes\.txt is not a folder/);
    }
    lab.write({ 'wompland.json': JSON.stringify(CONFIG) });
  });

  it('without collections is only hosted', async () => {
    const { collections: _, ...config } = CONFIG;
    lab.write({ 'wompland.json': JSON.stringify(config) });
    assert.doesNotMatch(await pageAt('/sites/blog'), />\s*Content\s*</);
    assert.equal((await lab.open(STORIES)).status, 404);
  });
});
