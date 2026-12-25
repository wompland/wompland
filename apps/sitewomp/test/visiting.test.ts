import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { Lab, Laptop, SITE_FILES } from './lab.ts';

const SITE = 'https://blog.sites.example';
let lab: Lab;

before(async () => {
  lab = await Lab.start();
  const files = {
    ...SITE_FILES,
    'extra/404.html': 'no such page',
    'extra/a name/ü.css': 'a{}',
    'extra/feed.xml': '<rss/>',
    'extra/feed/index.xml': '<rss/>',
    'extra/feed/atom/index.atom': '<feed/>',
    'extra/feed/json/index.json': '{}',
    'extra/both/index.html': 'a page',
    'extra/both/index.xml': '<rss/>',
  };
  await lab.add(new Laptop(join(lab.root, 'ada'), files));
});
after(() => lab.stop());

describe('a visitor', () => {
  it('gets the page of a folder at its address with a slash', async () => {
    assert.equal(await lab.page('/about/'), 'about');
    const { status, headers } = await lab.visit(`${SITE}/about?from=x`);
    assert.equal(status, 301);
    const target = new URL(headers.get('location') ?? '', `${SITE}/about`);
    assert.equal(target.href, `${SITE}/about/?from=x`);
  });

  it('gets the feed of a folder without a page at the address of the folder', async () => {
    const feedAt = async (path: string) => {
      const response = await lab.visit(SITE + path);
      return [response.status, response.headers.get('content-type'), await response.text()];
    };
    assert.deepEqual(await feedAt('/feed/'), [200, 'application/rss+xml; charset=utf-8', '<rss/>']);
    assert.deepEqual(await feedAt('/feed/atom/'), [
      200,
      'application/atom+xml; charset=utf-8',
      '<feed/>',
    ]);
    assert.deepEqual(await feedAt('/feed/json/'), [
      200,
      'application/feed+json; charset=utf-8',
      '{}',
    ]);
    assert.equal((await lab.visit(`${SITE}/feed`)).headers.get('location'), './feed/');
    assert.equal(await lab.page('/both/'), 'a page');
  });

  it('is not sent to another website by an address with two slashes', async () => {
    const { status, headers } = await lab.visit(`${SITE}//about`);
    assert.equal(status, 404);
    assert.equal(headers.get('location'), null);
  });

  it('gets the right type of each file', async () => {
    const typeOf = async (path: string) =>
      (await lab.visit(SITE + path)).headers.get('content-type');
    assert.equal(await typeOf('/'), 'text/html; charset=utf-8');
    assert.equal(await typeOf('/a%20name/%C3%BC.css'), 'text/css; charset=utf-8');
    assert.equal(await typeOf('/feed.xml'), 'application/xml; charset=utf-8');
    assert.equal(await typeOf('/feed/atom/index.atom'), 'application/atom+xml; charset=utf-8');
  });

  it('gets the site’s own page for what is not there', async () => {
    for (const path of ['/nothing', '/%zz', '/..%2f..%2fpackage.json', '/../page.txt']) {
      const response = await lab.visit(SITE + path);
      assert.equal(response.status, 404);
      assert.equal(await response.text(), 'no such page');
    }
  });

  it('gets a file again only when it changed, also after Caddy packed it', async () => {
    const etag = (await lab.visit(`${SITE}/`)).headers.get('etag') ?? '';
    const statusWith = async (tag: string) =>
      (await lab.visit(`${SITE}/`, { headers: { 'if-none-match': tag } })).status;
    assert.equal(await statusWith(etag), 304);
    assert.equal(await statusWith(`W/"x", ${etag.replace(/"$/, '-gzip"')}`), 304);
    assert.equal(await statusWith('"other"'), 200);
  });

  it('can only read', async () => {
    assert.equal((await lab.visit(`${SITE}/`, { method: 'POST' })).status, 405);
    const head = await lab.visit(`${SITE}/`, { method: 'HEAD' });
    assert.equal(head.headers.get('content-length'), String('one\ntwo\nthree\n'.length));
    assert.equal(await head.text(), '');
  });
});

describe('each host', () => {
  it('gets only its own', async () => {
    assert.equal((await lab.visit('https://other.example/')).status, 404);
    assert.equal((await lab.visit('https://sites.example/')).status, 404);
    assert.equal((await lab.visit(`${SITE}/healthz`)).status, 404);
    const admin = await lab.visit(`${SITE}/sites/blog`, { headers: { 'x-person': 'ada' } });
    assert.equal(admin.status, 404);
  });

  it('gets a certificate only when it is a site here', async () => {
    const check = async (domain: string) =>
      (await lab.visit(`http://127.0.0.1:8794/domain-check?domain=${domain}`)).status;
    assert.equal(await check('blog.sites.example'), 200);
    assert.equal(await check('BLOG.sites.example'), 200);
    assert.equal(await check('other.sites.example'), 404);
    assert.equal(await check(''), 404);
  });
});
