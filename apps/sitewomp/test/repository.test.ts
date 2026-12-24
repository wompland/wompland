import assert from 'node:assert/strict';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { BLOG, git, Lab, Laptop, until } from './lab.ts';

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

  it('come in when the repository renamed its main branch', async () => {
    git(laptop.remote, 'branch', '-m', 'trunk', 'main');
    git(laptop.remote, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    lab.write({ 'page.txt': 'after the rename' });
    await lab.build();
    await until('it is pushed to main', () =>
      git(laptop.remote, 'log', '--format=%s', 'main').startsWith('Update page.txt'),
    );
    assert.equal(lab.site().syncProblem, undefined);
  });

  it('do not overwrite a file that the site ignores', async () => {
    laptop.push({ '.gitignore': 'notes.txt\n' });
    await lab.publisher.update(BLOG);
    lab.write({ 'notes.txt': 'mine' });
    laptop.push({ '.gitignore': '', 'notes.txt': 'theirs' });
    await lab.publisher.update(BLOG);
    assert.equal(lab.read('notes.txt'), 'mine');
    assert.match(lab.site().syncProblem ?? '', /notes\.txt/);
  });

  it('bring an edit that nobody built yet to the repository too', async () => {
    lab.write({ 'page.txt': 'edited over SSH' });
    laptop.push({ 'other.txt': 'x' });
    await lab.publisher.update(BLOG);
    await pushed('Update page.txt');
    assert.equal(await lab.page(), 'edited over SSH');
  });

  it('are built also when SiteWomp stops right after they came in', async () => {
    laptop.push({ 'page.txt': 'from the laptop' });
    const markSaved = lab.sites.markSaved.bind(lab.sites);
    let marks = 0;
    lab.sites.markSaved = (name, author) => {
      if (++marks > 1) throw new Error('stopped');
      markSaved(name, author);
    };
    await lab.publisher.update(BLOG);
    await lab.settled();
    assert.equal(await lab.page(), 'from the laptop');
  });
});
