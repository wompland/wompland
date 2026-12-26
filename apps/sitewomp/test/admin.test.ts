import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { BLOG, Lab, Laptop, siteName } from './lab.ts';

const NEW = { name: 'notes', repository: 'https://github.com/ada/notes' };
const NOTES = siteName('notes');
let lab: Lab;
let laptop: Laptop;

before(async () => {
  lab = await Lab.start();
  laptop = new Laptop(join(lab.root, 'ada'));
  await lab.add(laptop);
});
after(() => lab.stop());

describe('someone who is not signed in', () => {
  it('reads what SiteWomp is, and is sent to sign in elsewhere', async () => {
    const home = await lab.visit('https://site.example/');
    assert.match(await home.text(), /puts your website live in seconds/);
    for (const path of ['/new', '/sites/blog', '/sites/nothing']) {
      const response = await lab.visit(`https://site.example${path}`);
      assert.equal(response.headers.get('location'), '/auth/login');
    }
  });
});

describe('the admin', () => {
  it('shows a person only their own sites', async () => {
    const mine = await (await lab.open('/')).text();
    assert.match(mine, /https:\/\/blog\.sites\.example\//);
    assert.match(mine, /took \d+\.\d seconds to go live/);
    assert.match(await (await lab.open('/', 'eve')).text(), /You have no sites yet/);
  });

  it('answers for someone else’s site as if it were not there', async () => {
    assert.equal((await lab.open('/sites/blog', 'eve')).status, 404);
    for (const action of [
      'build',
      'update',
      'rollback',
      'remove',
      'domains',
      'main-domain',
      'remove-domain',
      'webhook',
      'remove-webhook',
    ]) {
      const path = `/sites/blog/${action}`;
      assert.equal((await lab.submit(path, {}, { person: 'eve' })).status, 404);
    }
  });

  it('takes no form from another website', async () => {
    const origin = 'https://blog.sites.example';
    assert.equal((await lab.submit('/sites/blog/build', {}, { origin })).status, 403);
  });

  it('updates a site from its repository', async () => {
    laptop.push({ 'other.txt': 'from the laptop' });
    await lab.submit('/sites/blog/update');
    assert.match(await (await lab.open('/sites/blog')).text(), /Updating the site/);
    await lab.settled();
    assert.equal(lab.read('other.txt'), 'from the laptop');
  });

  it('builds a site, and says so until that is done', async () => {
    lab.write({ 'page.txt': 'built from the admin' });
    assert.equal(
      (await lab.submit('/sites/blog/build')).headers.get('location'),
      '/sites/blog/hosting',
    );
    assert.match(await (await lab.open('/')).text(), /data-waiting="true"[\s\S]*Working…/);
    assert.match(
      await (await lab.open('/sites/blog')).text(),
      /data-waiting="true"[\s\S]*Updating the site/,
    );
    await lab.settled();
    assert.doesNotMatch(await (await lab.open('/sites/blog')).text(), /data-waiting|waiting\.js/);
    assert.equal(await lab.page(), 'built from the admin');
  });

  it('goes back to an earlier release, and to nothing else', async () => {
    await lab.build();
    const live = lab.site().liveRelease;
    const page = await (await lab.open('/sites/blog')).text();
    const [, earlier = ''] = /name="release" value="([^"]+)"/.exec(page) ?? [];
    assert.notEqual(earlier, live);
    await lab.submit('/sites/blog/rollback', { release: earlier });
    assert.equal(lab.site().liveRelease, earlier);
    const answer = await lab.submit('/sites/blog/rollback', { release: '../../keys' });
    assert.equal(answer.status, 404);
    assert.equal(lab.site().liveRelease, earlier);
  });

  it('shows the log of a build that failed as text', async () => {
    const good = lab.read('package.json');
    lab.write({ 'package.json': '{"scripts":{"build":"echo \'<b>why</b>\'; exit 1"}}' });
    await lab.build();
    const page = await (await lab.open('/sites/blog')).text();
    assert.match(page, /The build failed[\s\S]*&lt;b&gt;why&lt;\/b&gt;/);
    lab.write({ 'package.json': good });
    await lab.build();
  });

  it('says why a site and its repository differ', async () => {
    lab.sites.setSyncProblem(BLOG, 'Permission <denied>');
    const page = await (await lab.open('/sites/blog')).text();
    assert.match(page, /are not the same[\s\S]*Permission &lt;denied&gt;/);
  });

  it('does not remove a site that was live', async () => {
    await lab.submit('/sites/blog/remove');
    assert.ok(lab.sites.get(BLOG));
  });
});

describe('adding a site', () => {
  it('shows a key for its repository, and can be undone', async () => {
    const { headers } = await lab.submit('/new', NEW);
    assert.equal(headers.get('location'), '/sites/notes');
    const page = await (await lab.open('/sites/notes')).text();
    assert.match(page, /ssh-ed25519 \S+ sitewomp notes/);
    assert.match(page, /https:\/\/github\.com\/ada\/notes\/settings\/keys\/new/);
    assert.doesNotMatch(page, /PRIVATE KEY/);

    lab.sites.markSaved(NOTES);
    await lab.submit('/sites/notes/remove');
    assert.ok(lab.sites.get(NOTES), 'a site is not removed during a build');
    lab.sites.buildFailed(lab.site(NOTES), 'no wompland.json');
    assert.doesNotMatch(await (await lab.open('/sites/notes')).text(), /Visitors still see/);

    await lab.submit('/sites/notes/remove');
    assert.equal(lab.sites.get(NOTES), undefined);
    assert.equal(existsSync(lab.folders.key(NOTES)), false);
    assert.equal((await lab.submit('/new', NEW)).status, 303);
  });

  it('says what is wrong, and keeps what was typed', async () => {
    for (const fields of [
      { ...NEW, name: 'Not a name' },
      { ...NEW, name: 'www' },
      { ...NEW, name: 'blog' },
      { ...NEW, name: 'other', repository: 'ssh://example.com/x' },
      { ...NEW, name: 'other', repository: '--upload-pack=x' },
    ]) {
      const response = await lab.submit('/new', fields);
      assert.ok([400, 409].includes(response.status));
      const page = await response.text();
      assert.match(page, /aria-invalid="true"/);
      assert.ok(page.includes(`value="${fields.name}"`));
    }
  });
});
