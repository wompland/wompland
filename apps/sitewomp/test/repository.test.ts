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

describe('changes in the repository', () => {
  it('come in with an update, and go live', async () => {
    laptop.push({ 'page.txt': 'from the laptop\n' });
    await lab.publisher.update(BLOG);
    await lab.settled();
    assert.equal(await lab.page(), 'from the laptop\n');
    assert.equal(laptop.log('%s').length, 2);
  });

  it('are merged with a save that came before them', async () => {
    laptop.push({ 'other.txt': 'from the laptop\n' });
    lab.write({ 'page.txt': 'from the site\n' });
    await lab.build();
    await pushed('Merge the changes from the repository');
    await lab.settled();
    assert.equal(lab.read('other.txt'), 'from the laptop\n');
    assert.equal(laptop.read('page.txt'), 'from the site\n');
    assert.equal(await lab.page(), 'from the site\n');
    assert.equal(lab.site().syncProblem, undefined);
  });

  it('leave a change alone that no commit has yet', async () => {
    lab.write({ 'extra/draft.html': 'mine' });
    laptop.push({ 'other.txt': 'x' });
    await lab.publisher.update(BLOG);
    await lab.settled();
    assert.equal(lab.read('extra/draft.html'), 'mine');
    assert.equal(lab.read('other.txt'), 'x');
  });

  it('change nothing when both sides changed the same lines, until those are equal', async () => {
    laptop.push({ 'page.txt': 'theirs\n' });
    lab.write({ 'page.txt': 'ours\n' });
    await lab.build();
    await until('the conflict shows', () => lab.site().syncProblem !== undefined);
    assert.match(lab.site().syncProblem ?? '', /changed the same lines, in page\.txt/);
    assert.equal(lab.read('page.txt'), 'ours\n');
    assert.equal(await lab.page(), 'ours\n');
    assert.equal(laptop.read('page.txt'), 'theirs\n');

    lab.write({ 'page.txt': 'theirs\n' });
    await lab.build();
    await pushed('Merge the changes from the repository');
    await lab.settled();
    assert.equal(lab.site().syncProblem, undefined);
    assert.equal(await lab.page(), 'theirs\n');
  });
});
