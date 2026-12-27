import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';

import { siteName, git, Lab, Laptop, SITE_FILES, until, writeFiles } from './lab.ts';

const SETTINGS = 'content/_data/site.json';

let lab: Lab;
let count = 0;
let name = siteName('empty');
let remote: string;

before(async () => {
  lab = await Lab.start();
  const { 'wompland.json': _, ...files } = SITE_FILES;
  const settings = JSON.stringify({ title: 'Starter', url: 'https://old.example' });
  const starter = new Laptop(join(lab.root, 'starter'), { 'page.txt': 'old\n' });
  starter.tag('v1.9.0');
  starter.push({
    ...files,
    [SETTINGS]: settings,
    'CHANGELOG.md': 'Of the starter\n',
    '.github/workflows/ci.yml': 'name: ci\n',
  });
  starter.tag('v1.10.0');
  // None of these is for new sites.
  starter.push({ 'page.txt': 'not released\n' });
  for (const tag of ['v1.11.0-beta.1', 'v2.0.0', 'v10.0.0']) starter.tag(tag);
  Object.assign(lab.starter, { repository: starter.remote });
});
after(() => lab.stop());

beforeEach(async () => {
  count += 1;
  name = siteName(`empty-${count}`);
  remote = join(lab.root, `${name}.git`);
  mkdirSync(remote);
  git(lab.root, 'init', '--quiet', '--bare', '--initial-branch=main', remote);
  await lab.add({ remote }, name);
});

const page = async () => (await lab.open(`/sites/${name}`)).text();
const visit = async () => (await lab.visit(`https://${name}.sites.example/`)).text();
const start = async (person = 'ada') => {
  const response = await lab.submit(`/sites/${name}/start`, {}, { person });
  await lab.settled(name);
  return response;
};
const update = async () => {
  await lab.publisher.update(name);
  await lab.settled(name);
};
/** Pushes from a laptop, to what is in the repository or as its first commit. */
const pushFromLaptop = (files: Record<string, string>) => {
  const folder = join(lab.root, `${name}-laptop`);
  git(lab.root, 'clone', '--quiet', remote, folder);
  git(folder, 'checkout', '--quiet', '-B', 'main');
  writeFiles(folder, files);
  git(folder, 'add', '--all');
  git(folder, 'commit', '--quiet', '-m', 'From the laptop');
  git(folder, 'push', '--quiet', 'origin', 'main');
};

describe('a site with an empty repository', () => {
  it('is offered a starter, and no problem', async () => {
    const text = await page();
    assert.match(text, /It is empty[\s\S]*Start with 11ty-mdweb/);
    assert.doesNotMatch(text, /are not the same/);
  });

  it('starts only for its owner', async () => {
    assert.equal((await start('eve')).status, 404);
    assert.equal(lab.site(name).savedAt, 0);
  });

  it('goes live with the files of the starter', async () => {
    await start();
    assert.equal(await visit(), 'one\ntwo\nthree\n');
    assert.equal(lab.site(name).syncProblem, undefined);
  });

  it('gets one commit, which knows how to build and where the site is', async () => {
    await start();
    assert.equal(git(remote, 'log', '--format=%s', 'main').trim(), 'Start from starter 1.10.0');
    assert.match(git(remote, 'show', 'main:wompland.json'), /"build": "npm run build"/);
    assert.deepEqual(JSON.parse(git(remote, 'show', `main:${SETTINGS}`)), {
      title: 'Starter',
      url: `https://${name}.sites.example`,
    });
  });

  it('does not get the files that release the starter', async () => {
    await start();
    const files = git(remote, 'ls-tree', '-r', '--name-only', 'main').split('\n');
    assert.deepEqual(
      files.filter((file) => file.startsWith('.github') || file === 'CHANGELOG.md'),
      [],
    );
  });

  it('says so when the starter has no release, and can start later', async () => {
    lab.starter.major = 3;
    await start();
    assert.match(lab.site(name).syncProblem ?? '', /could not get starter/);
    lab.starter.major = 1;
    await update();
    await start();
    assert.equal(await visit(), 'one\ntwo\nthree\n');
  });

  it('starts once', async () => {
    await start();
    const { savedAt } = lab.site(name);
    await start();
    assert.equal(lab.site(name).savedAt, savedAt);
    assert.equal(git(remote, 'rev-list', '--count', '--all').trim(), '1');
  });

  it('takes later updates as any other site', async () => {
    await start();
    pushFromLaptop({ 'page.txt': 'From the laptop\n' });
    await update();
    assert.equal(await visit(), 'From the laptop\n');
  });

  it('gets the files that someone pushed first instead', async () => {
    pushFromLaptop({ ...SITE_FILES, 'page.txt': 'My own\n' });
    await start();
    assert.match(lab.site(name).syncProblem ?? '', /not empty any more/);
    await update();
    assert.equal(await visit(), 'My own\n');
  });

  it('is not live before the repository takes the files, and can start again', async () => {
    const hook = join(remote, 'hooks', 'pre-receive');
    mkdirSync(join(remote, 'hooks'), { recursive: true });
    writeFileSync(hook, '#!/bin/sh\necho The key is read only >&2\nexit 1\n');
    chmodSync(hook, 0o755);
    await start();
    assert.equal(lab.site(name).savedAt, 0);
    assert.match(await page(), /The key is read only[\s\S]*Allow write access/);
    rmSync(hook);
    await update();
    await start();
    assert.equal(await visit(), 'one\ntwo\nthree\n');
  });
});

describe('a site whose repository was emptied', () => {
  it('fills it again', async () => {
    await start();
    git(remote, 'update-ref', '-d', 'refs/heads/main');
    await update();
    await until('it is pushed', () => git(remote, 'rev-list', '--all').trim() !== '');
    assert.equal(lab.site(name).syncProblem, undefined);
  });
});
