import assert from 'node:assert/strict';
import { existsSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { BLOG, Lab, Laptop, until } from './lab.ts';

let lab: Lab;
let laptop: Laptop;

beforeEach(async () => {
  lab = await Lab.start();
  laptop = new Laptop(join(lab.root, 'ada'));
  await lab.add(laptop);
});
afterEach(() => lab.stop());

const pushed = (subject: string) =>
  until(`"${subject}" is pushed`, () => laptop.log('%s')[0] === subject);

describe('releases', () => {
  it('can be gone back to, without a change to the files', async () => {
    const first = lab.site().liveRelease;
    lab.write({ 'page.txt': 'second' });
    await lab.build();
    assert.ok(first);
    await lab.publisher.rollBack(BLOG, first);
    assert.equal(await lab.page(), 'one\ntwo\nthree\n');
    assert.equal(lab.read('page.txt'), 'second');
    await lab.build();
    assert.equal(await lab.page(), 'second');
  });

  it('can be gone back to at once while a build runs, which then changes nothing', async () => {
    const first = lab.site().liveRelease;
    assert.ok(first);
    lab.write({ 'package.json': '{"scripts":{"build":"exit 1"}}' });
    await lab.build();
    lab.write({
      'package.json': JSON.stringify({
        scripts: {
          build:
            'touch started; sleep 1; mkdir -p _site; echo bad > _site/index.html; touch finished',
        },
      }),
    });
    lab.publisher.publish(BLOG, 'Ada Lovelace');
    await until('the build runs', () => existsSync(join(lab.folders.workspace(BLOG), 'started')));
    lab.publisher.publish(BLOG, 'Ada Lovelace');
    await lab.publisher.rollBack(BLOG, first);
    assert.equal(existsSync(join(lab.folders.workspace(BLOG), 'finished')), false);
    await until('the work is done', () => lab.site().uncommittedBy.length === 0);
    assert.equal(await lab.page(), 'one\ntwo\nthree\n');
    assert.equal(lab.site().liveRelease, first);
    assert.equal(lab.site().failure, undefined);
  });
});

describe('old releases', () => {
  it('are deleted, but for the newest five', async () => {
    for (let save = 1; save <= 6; save++) await lab.build();
    const count = () => readdirSync(lab.folders.releases(BLOG)).length;
    await until('five are left', () => count() === 5);
  });
});

describe('after a restart', () => {
  it('shows what was live, and finishes the save that was not', async () => {
    lab.write({
      'page.txt': 'saved before the crash',
      'package.json': JSON.stringify({
        scripts: { build: 'sleep 0.5; mkdir -p _site; cp page.txt _site/index.html' },
      }),
    });
    await lab.restart(() => lab.sites.markSaved(BLOG, 'Ada Lovelace'));
    assert.equal(await lab.page(), 'one\ntwo\nthree\n');
    await lab.settled();
    assert.equal(await lab.page(), 'saved before the crash');
    await pushed('Update 2 files');
  });

  it('goes on when git was stopped in the middle of its work', async () => {
    writeFileSync(join(lab.folders.git(BLOG), 'index.lock'), '');
    await lab.restart();
    lab.write({ 'page.txt': 'after the crash' });
    await lab.build();
    await pushed('Update page.txt');
  });

  it('pushes what it could not before, and takes the warning away', async () => {
    renameSync(laptop.remote, `${laptop.remote}.away`);
    lab.write({ 'page.txt': 'offline' });
    await lab.build();
    await until('the problem shows', () => lab.site().syncProblem !== undefined);
    renameSync(`${laptop.remote}.away`, laptop.remote);
    await lab.restart();
    await pushed('Update page.txt');
    await until('the warning is gone', () => lab.site().syncProblem === undefined);
  });
});
