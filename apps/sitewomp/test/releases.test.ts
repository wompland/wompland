import assert from 'node:assert/strict';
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
});

describe('after a restart', () => {
  it('shows what was live, and finishes the save that was not', async () => {
    lab.write({ 'page.txt': 'saved before the crash' });
    lab.sites.markSaved(BLOG, 'Ada Lovelace');
    lab.sites.close();
    await lab.restart();
    assert.equal(await lab.page(), 'one\ntwo\nthree\n');
    await lab.settled();
    assert.equal(await lab.page(), 'saved before the crash');
    await pushed('Update page.txt');
  });
});
