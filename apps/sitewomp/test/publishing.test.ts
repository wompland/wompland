import assert from 'node:assert/strict';
import { existsSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { BLOG, EMAIL, Lab, Laptop, siteName, until } from './lab.ts';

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

describe('a new site', () => {
  it('gets its files from the main branch of its repository, and is live', async () => {
    assert.equal(await lab.page(), 'one\ntwo\nthree\n');
    assert.equal(lab.site().failure, undefined);
    assert.equal(lab.site().syncProblem, undefined);
    assert.equal(laptop.log('%s').length, 1);
  });
});

describe('the build of one site', () => {
  const NOTES = siteName('notes');
  const slow = JSON.stringify({
    build: 'touch started; until [ -e go ]; do sleep 0.05; done; mkdir _site',
    output: '_site',
  });
  const startSlowBuild = async () => {
    lab.write({ 'wompland.json': slow });
    lab.publisher.publish(BLOG, 'Ada');
    const started = join(lab.folders.workspace(BLOG), 'started');
    await until('the build runs', () => existsSync(started));
  };

  it('keeps nobody from the files of another, which are closed to it', async () => {
    await startSlowBuild();
    const other = new Laptop(join(lab.root, 'other'));
    lab.sites.add({ name: NOTES, owner: lab.site().owner, remote: other.remote });
    await lab.publisher.update(NOTES);
    assert.equal(lab.publisher.isBusy(lab.site()), true);
    assert.equal(lab.read('page.txt', NOTES), 'one\ntwo\nthree\n');
    assert.equal(statSync(lab.folders.workspace(NOTES)).mode & 0o777, 0o700);
    lab.write({ go: '' });
    await lab.settled();
    await lab.settled(NOTES);
  });

  it('is still going on after the person went back to an earlier release', async () => {
    const { liveRelease } = lab.site();
    assert.ok(liveRelease);
    await startSlowBuild();
    await lab.publisher.rollBack(BLOG, liveRelease);
    const page = await (await lab.open('/sites/blog')).text();
    assert.match(page, /data-waiting="true"/);
    assert.equal(lab.publisher.isBusy(lab.site()), true);
    lab.write({ go: '' });
    await lab.settled();
  });
});

describe('a save', () => {
  it('goes live, and then to the repository in the name of who made it', async () => {
    lab.write({ 'page.txt': 'new\n' });
    await lab.build();
    assert.equal(await lab.page(), 'new\n');
    await pushed('Update page.txt');
    assert.equal(laptop.log('%an <%ae>')[0], `Ada Lovelace <${EMAIL}>`);
    assert.equal(laptop.read('page.txt'), 'new\n');
    assert.throws(() => laptop.read('_site/index.html'));
  });

  it('goes live while the repository cannot be reached, and is pushed later', async () => {
    const away = `${laptop.remote}.away`;
    renameSync(laptop.remote, away);
    lab.write({ 'page.txt': 'offline\n' });
    await lab.build();
    assert.equal(await lab.page(), 'offline\n');
    await until('the problem shows', () => lab.site().syncProblem !== undefined);
    renameSync(away, laptop.remote);
    await lab.publisher.update(BLOG);
    await pushed('Update page.txt');
    assert.equal(lab.site().syncProblem, undefined);
  });

  it('brings in what was pushed while the repository could not be reached', async () => {
    const away = `${laptop.remote}.away`;
    laptop.push({ 'page.txt': 'pushed\n' });
    renameSync(laptop.remote, away);
    await lab.publisher.update(BLOG);
    assert.notEqual(lab.site().syncProblem, undefined);
    renameSync(away, laptop.remote);
    await lab.build();
    await until('the push is live', async () => (await lab.page()) === 'pushed\n');
    await until('the warning is gone', () => lab.site().syncProblem === undefined);
  });

  it('leaves a warning about the repository until that is repaired', async () => {
    laptop.push({ '.gitignore': '_site\nlocal.txt\n' });
    await lab.publisher.update(BLOG);
    await lab.settled();
    lab.write({ 'local.txt': 'only here' });
    laptop.push({ '.gitignore': '_site\n', 'local.txt': 'pushed', 'page.txt': 'pushed\n' });
    await lab.publisher.update(BLOG);
    const warning = lab.site().syncProblem ?? '';
    assert.match(warning, /which it ignores/);
    lab.publisher.publish(BLOG);
    await lab.settled();
    assert.equal(lab.site().syncProblem, warning);
    rmSync(join(lab.folders.workspace(BLOG), 'local.txt'));
    await lab.build();
    await until('the push is live', async () => (await lab.page()) === 'pushed\n');
    assert.equal(lab.site().syncProblem, undefined);
  });

  it('takes pages of deleted files offline', async () => {
    rmSync(join(lab.folders.workspace(BLOG), 'extra/about'), { recursive: true });
    await lab.build();
    assert.equal((await lab.visit('https://blog.sites.example/about/')).status, 404);
  });

  it('is not committed before its own build, when it came during another', async () => {
    const build =
      'sleep 0.5; grep -v broken page.txt && mkdir -p _site && cp page.txt _site/index.html';
    lab.write({ 'package.json': JSON.stringify({ scripts: { build } }), 'page.txt': 'good' });
    const save = (text: string, author: string) =>
      lab.publisher.withWorkspace(lab.site(), (root) => {
        lab.publisher.publish(BLOG, author);
        writeFileSync(join(root, 'page.txt'), text);
        return Promise.resolve();
      });
    await save('good', 'Ada');
    await save('broken', 'Eve');
    await lab.settled();
    assert.match(lab.site().failure?.log ?? '', /exit code/);
    assert.deepEqual(lab.site().uncommittedBy, ['Ada', 'Eve']);
    assert.equal(laptop.log('%s').length, 1);
  });

  it('makes no commit when nothing changed', async () => {
    await lab.build();
    await until('it is seen as committed', () => lab.site().uncommittedBy.length === 0);
    assert.equal(laptop.log('%s').length, 1);
  });

  it('makes one more build for all the saves during a build', async () => {
    lab.write({
      'package.json': JSON.stringify({
        scripts: {
          build: 'echo >> .cache-builds; sleep 0.3; mkdir -p _site; cp page.txt _site/index.html',
        },
      }),
    });
    for (let save = 1; save <= 10; save++) {
      lab.write({ 'page.txt': `${save}` });
      lab.publisher.publish(BLOG, 'Ada Lovelace');
    }
    await lab.settled();
    assert.equal(await lab.page(), '10');
    assert.ok(lab.read('.cache-builds').length <= 2);
  });

  it('keeps names that git would read as something else out of the commit', async () => {
    lab.write({ 'page.txt': 'x' });
    lab.publisher.publish(BLOG, 'Eve <root@example.com>');
    await lab.settled();
    await pushed('Update page.txt');
    assert.equal(laptop.log('%ae')[0], EMAIL);
  });
});

describe('a build that fails', () => {
  it('changes nothing for visitors, says why, and is not committed until it is repaired', async () => {
    const good = lab.read('package.json');
    lab.write({ 'package.json': '{"scripts":{"build":"echo the reason; exit 3"}}' });
    await lab.build();
    assert.equal(await lab.page(), 'one\ntwo\nthree\n');
    assert.match(lab.site().failure?.log ?? '', /the reason[\s\S]*exit code/);
    assert.equal(laptop.log('%s').length, 1);
    lab.write({ 'package.json': good, 'page.txt': 'repaired' });
    await lab.build();
    assert.equal(await lab.page(), 'repaired');
    assert.equal(lab.site().failure, undefined);
    await pushed('Update page.txt');
  });

  it('is a failure when it makes no files', async () => {
    lab.write({ 'package.json': '{"scripts":{"build":"mkdir _site"}}' });
    await lab.build();
    assert.match(lab.site().failure?.log ?? '', /put nothing in _site/);
    assert.equal(await lab.page(), 'one\ntwo\nthree\n');
  });

  it('says what is wrong with wompland.json', async () => {
    for (const [content, problem] of [
      ['{', /not valid JSON/],
      ['{"build":"x","output":"."}', /output has to be a folder inside the site/],
      ['{"build":"x","output":"../other"}', /output has to be a folder inside the site/],
      ['{"build":"x","output":"_site","domain":"x"}', /domain/],
    ] as const) {
      lab.write({ 'wompland.json': content });
      await lab.build();
      assert.match(lab.site().failure?.log ?? '', problem);
    }
  });
});
