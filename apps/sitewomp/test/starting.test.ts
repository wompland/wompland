import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { personIdOf } from '../src/site.ts';
import { BLOG, git, Lab, Laptop, SITE_FILES, until } from './lab.ts';

let lab: Lab;
let remote: string;

before(async () => {
  lab = await Lab.start();
  const { 'wompland.json': _, ...files } = SITE_FILES;
  const settings = JSON.stringify({ title: 'Starter', url: 'https://old.example' });
  const starter = new Laptop(join(lab.root, 'starter'), {
    ...files,
    'content/_data/site.json': settings,
  });
  Object.assign(lab.starter, { repository: starter.remote, commit: starter.log('%H')[0] });
  remote = join(lab.root, 'empty.git');
  mkdirSync(remote);
  git(lab.root, 'init', '--quiet', '--bare', '--initial-branch=trunk', remote);
  await lab.add({ remote } as Laptop);
});
after(() => lab.stop());

const page = async () => (await lab.open('/sites/blog')).text();

describe('a site with an empty repository', () => {
  it('is offered a starter, and no problem', async () => {
    const text = await page();
    assert.match(text, /It is empty[\s\S]*Start with 11ty-mdweb/);
    assert.doesNotMatch(text, /are not the same/);
  });

  it('starts only for its owner', async () => {
    const response = await lab.submit('/sites/blog/start', {}, { person: 'eve' });
    assert.equal(response.status, 404);
    assert.equal(lab.site().owner, personIdOf('ada'));
    assert.equal(lab.site().savedAt, 0);
  });

  it('goes live with the files of the starter at its own address, and pushes them', async () => {
    await lab.submit('/sites/blog/start');
    await lab.settled();
    assert.equal(await lab.page(), 'one\ntwo\nthree\n');
    const log = () => git(remote, 'log', '--all', '--format=%an: %s').trimEnd().split('\n');
    await until('it is pushed', () => log()[0] !== '');
    assert.deepEqual(log(), ['ada Lovelace: Update 2 files', 'SiteWomp: Start from starter']);
    const settings = git(remote, 'show', 'main:content/_data/site.json');
    assert.deepEqual(JSON.parse(settings), {
      title: 'Starter',
      url: 'https://blog.sites.example',
    });
    assert.equal(lab.site().syncProblem, undefined);
  });

  it('does not start again, and takes updates as any other site', async () => {
    await lab.submit('/sites/blog/start');
    await lab.publisher.update(BLOG);
    await lab.settled();
    assert.equal(lab.site().syncProblem, undefined);
    assert.equal(git(remote, 'rev-list', '--count', '--all').trim(), '2');
  });
});
