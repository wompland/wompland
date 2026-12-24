import assert from 'node:assert/strict';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { personIdOf } from '../src/site.ts';
import { APP_URL, BLOG, Lab, Laptop, siteName, until, type Agent } from './lab.ts';

let lab: Lab;
let laptop: Laptop;
let agent: Agent;

beforeEach(async () => {
  lab = await Lab.start();
  laptop = new Laptop(join(lab.root, 'ada'));
  await lab.add(laptop);
  agent = await lab.agent();
});
afterEach(() => lab.stop());

const pushed = (subject: string) =>
  until(`"${subject}" is pushed`, () => laptop.log('%s')[0] === subject);

describe('an agent', () => {
  it('gets only the tools that the person allowed', async () => {
    const reading = ['list_sites', 'list_files', 'read_file', 'build_status'];
    const writing = ['save_files', 'update_site'];
    assert.deepEqual(await agent.tools(), [...reading, ...writing]);
    assert.deepEqual(await (await lab.agent(['sitewomp.sites.read'])).tools(), reading);
    assert.deepEqual(await (await lab.agent(['sitewomp.sites.write'])).tools(), writing);
  });

  it('gets nothing without a token', async () => {
    const response = await lab.visit(`${APP_URL}/mcp`, { method: 'POST' });
    assert.equal(response.status, 401);
  });

  it('sees only the sites of the person', async () => {
    assert.deepEqual(await agent.use('list_sites'), ['blog: https://blog.sites.example/']);
    const eves = await lab.agent(undefined, 'eve');
    assert.match((await eves.use('list_sites')).join(), /no sites yet/);
    for (const [tool, input] of [
      ['list_files', {}],
      ['read_file', { path: 'page.txt' }],
      ['build_status', {}],
      ['save_files', { write: [{ path: 'new.txt', text: 'eve' }] }],
      ['update_site', {}],
    ] as const) {
      assert.deepEqual(await eves.use(tool, { site: BLOG, ...input }), [
        'There is no site blog. See list_sites.',
      ]);
    }
  });
});

describe('the files that an agent sees', () => {
  it('are those of the site, without what git ignores', async () => {
    lab.write({ '.gitignore': '.cache\n', '.cache/x': 'x', 'node_modules/a/b.js': 'x' });
    const [files = ''] = await agent.use('list_files', { site: BLOG });
    assert.deepEqual(
      files.split('\n').map((line) => line.split(' ')[0]),
      [
        '.gitignore',
        'extra/about/index.html',
        'package-lock.json',
        'package.json',
        'page.txt',
        'wompland.json',
      ],
    );
    assert.match(files, /page\.txt \(14\)/);
  });

  it('come with their text only when they are text', async () => {
    assert.equal((await agent.read('page.txt')).text, 'one\ntwo\nthree\n');
    writeFileSync(join(lab.folders.workspace(BLOG), 'logo.png'), Buffer.from([0x89, 0x50, 0]));
    assert.equal((await agent.read('logo.png')).text, undefined);
    lab.write({ 'long.txt': 'x'.repeat(256 * 1024 + 1) });
    assert.equal((await agent.read('long.txt')).text, undefined);
    await assert.rejects(agent.read('nothing.txt'), /There is no file nothing\.txt/);
  });

  it('are never outside of the site', async () => {
    const secret = join(lab.root, 'data', 'secret');
    writeFileSync(secret, 'secret');
    const workspace = lab.folders.workspace(BLOG);
    symlinkSync(secret, join(workspace, 'link'));
    symlinkSync(join(lab.root, 'data'), join(workspace, 'folder'));
    const paths = ['link', 'folder/secret', '../../data/secret', secret, '.git/config', 'a//b'];
    for (const path of [...paths, 'extra/.GIT/config', 'node_modules/x.js', './page.txt', '']) {
      assert.doesNotMatch((await agent.use('read_file', { site: BLOG, path })).join(), /^version/);
      const answer = await agent.save({ write: [{ path, text: 'hacked' }] });
      assert.doesNotMatch(answer, /^Saved/, path);
    }
    assert.equal(readFileSync(secret, 'utf8'), 'secret');
  });
});

describe('a save of an agent', () => {
  it('is live when the agent hears of it, and is pushed in the name of both', async () => {
    await lab.open('/');
    const { version } = await agent.read('page.txt');
    const answer = await agent.save({
      write: [
        { path: 'page.txt', text: 'by the agent\n', version },
        { path: 'extra/new/index.html', text: 'new' },
      ],
    });
    assert.equal(answer, 'Saved. The last save is live at https://blog.sites.example/');
    assert.equal(await lab.page(), 'by the agent\n');
    assert.equal(await lab.page('/new/'), 'new');
    await pushed('Update 2 files');
    assert.equal(laptop.log('%an')[0], 'ada Lovelace with claude.example');
  });

  it('can delete files, and the folders that this leaves empty', async () => {
    const { version } = await agent.read('extra/about/index.html');
    lab.write({ 'extra/x.html': 'x' });
    assert.match(
      await agent.save({ delete: [{ path: 'extra/about/index.html', version }] }),
      /^Saved/,
    );
    assert.equal((await lab.visit('https://blog.sites.example/about/')).status, 404);
    assert.equal(existsSync(join(lab.folders.workspace(BLOG), 'extra/about')), false);
    assert.equal(lab.read('extra/x.html'), 'x');
  });

  it('changes nothing when any of its files changed in the meantime', async () => {
    const { version } = await agent.read('page.txt');
    lab.write({ 'page.txt': 'by someone else' });
    const answer = await agent.save({
      write: [
        { path: 'page.txt', text: 'mine', version },
        { path: 'new.txt', text: 'mine' },
        { path: 'wompland.json', text: '{}' },
      ],
    });
    assert.match(answer, /Nothing was saved/);
    assert.match(answer, /page\.txt has changed/);
    assert.match(answer, /wompland\.json is already there/);
    assert.equal(lab.read('page.txt'), 'by someone else');
    assert.throws(() => lab.read('new.txt'));
  });

  it('names each file once, and nothing as both a file and a folder', async () => {
    const write = (...paths: string[]) =>
      agent.save({ write: paths.map((path) => ({ path, text: 'x' })) });
    assert.match(await write('a', 'a'), /only once/);
    assert.match(await write('a', 'a/b'), /cannot be a file and hold/);
    assert.match(await write('page.txt/b'), /page\.txt is not a folder/);
    assert.match(await write('extra'), /not a normal file/);
    assert.match(await write(), /nothing to save/);
  });

  it('says why its build failed, and can then be repaired', async () => {
    const { version } = await agent.read('package.json');
    const good = lab.read('package.json');
    const broken = '{"scripts":{"build":"echo the reason; exit 3"}}';
    const answer = await agent.save({ write: [{ path: 'package.json', text: broken, version }] });
    assert.match(answer, /build failed[\s\S]*the reason/);
    assert.match((await agent.use('build_status', { site: BLOG })).join(), /the reason/);
    assert.equal(await lab.page(), 'one\ntwo\nthree\n');
    const next = await agent.read('package.json');
    const repair = { path: 'package.json', text: good, version: next.version };
    assert.match(await agent.save({ write: [repair] }), /is live/);
  });
});

describe('what an agent hears', () => {
  const status = async () => (await agent.use('build_status', { site: BLOG })).join();

  it('tells an earlier release from the last save', async () => {
    const earlier = lab.site().liveRelease;
    await agent.save({ write: [{ path: 'new.txt', text: 'x' }] });
    assert.ok(earlier);
    await lab.publisher.rollBack(BLOG, earlier);
    assert.match(await status(), /see an earlier release/);
  });

  it('says when the site and its repository differ', async () => {
    lab.sites.setSyncProblem(BLOG, 'Permission denied');
    assert.match(await status(), /is live[\s\S]*differ: Permission denied/);
  });

  it('is only the end of a long log', async () => {
    const { version } = await agent.read('package.json');
    const text = JSON.stringify({ scripts: { build: 'seq 1 9000; echo the end; exit 1' } });
    const answer = await agent.save({ write: [{ path: 'package.json', text, version }] });
    assert.match(answer, /the end/);
    assert.ok(answer.length < 9_000);
  });

  it('names nothing inside of SiteWomp when that has a problem', async () => {
    lab.sites.of = () => {
      throw new Error('/data/keys/blog is not there');
    };
    assert.deepEqual(await agent.use('list_sites'), ['SiteWomp could not do that.']);
  });

  it('is no list of files while a git repository is inside the site', async () => {
    lab.write({ 'inner/.git/config': '' });
    assert.match((await agent.use('list_files', { site: BLOG })).join(), /repository inside it/);
  });

  it('is that a site without files has none', async () => {
    const notes = { name: siteName('notes'), owner: personIdOf('ada'), remote: laptop.remote };
    lab.sites.add(notes);
    const save = { site: 'notes', write: [{ path: 'a.txt', text: 'x' }] };
    assert.match((await agent.use('save_files', save)).join(), /has no files yet/);
    assert.match((await agent.use('build_status', save)).join(), /Get the files/);
  });
});

describe('an update by an agent', () => {
  it('brings in what was pushed, and is live when the agent hears of it', async () => {
    laptop.push({ 'page.txt': 'from the laptop' });
    assert.match((await agent.use('update_site', { site: BLOG })).join(), /is live/);
    assert.equal(await lab.page(), 'from the laptop');
  });
});
