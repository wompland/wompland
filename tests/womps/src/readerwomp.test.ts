import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Browser } from './browser.ts';
import { Operator } from './operator.ts';
import { addReaderWomps, startReaderInAnApp, startSlowBlog } from './reader-in-an-app.ts';
import { freeAddress } from './running-app.ts';

let ada: Operator;

beforeEach(async () => {
  ada = await Operator.start();
});

afterEach(() => ada.stop());

/** Published yesterday, in every way that a feed can say which post it is. */
const ITEMS = [
  '<guid isPermaLink="false">tag:a</guid><link>/a</link>',
  '<guid>https://blog.example/?p=1&#038;b</guid>',
  "<link>b?x=1&amp;y=it's</link>",
  `<guid>${'long'.repeat(400)}</guid>`,
  '<description>Neither an id nor a link</description>',
];

/** A blog on this machine whose feed has `items`. */
async function startBlog(items: string[]): Promise<Server> {
  const pubDate = new Date(Date.now() - 24 * 60 * 60_000).toUTCString();
  const posts = items.map((item) => `<item>${item}<pubDate>${pubDate}</pubDate></item>`);
  const blog = createServer((_request, response) =>
    response.end(`<rss><channel><title>A blog</title>${posts.join('')}</channel></rss>`),
  ).listen(0);
  await once(blog, 'listening');
  return blog;
}

describe('ReaderWomp', () => {
  it('connects, makes a list for someone who has none, and says what is missing without RiverWomp', async () => {
    const opmlWomp = await ada.add('opmlwomp');
    const { address } = await ada.add('readerwomp', {
      OPMLWOMP_URL: opmlWomp.address,
      RIVERWOMP_URL: await freeAddress(),
    });
    const setup = await ada.browser.open(address);
    assert.equal(setup.url.href, `${address}/setup?connect=needs-person`);
    assert.match(setup.body, /asks if you agree[\s\S]*>Connect</);
    const question = await ada.browser.open(`${address}/auth/connect?return_to=/setup`);
    assert.match(question.body, /Connect ReaderWomp\?/);
    const chooseList = await ada.agree(question);
    assert.match(chooseList.body, /You have no lists yet/);
    // Nobody can approve what it asks of RiverWomp, which is not there.
    assert.match(chooseList.body, /RiverWomp: read your rivers/);
    const last = await ada.browser.submit(`${address}/setup/new-list`, { title: 'My feeds' });
    assert.match(last.body, /cannot let RiverWomp read the list[\s\S]*RiverWomp: read your rivers/);
    assert.match((await ada.browser.open(opmlWomp.address)).body, /My feeds/);
  });

  it('asks a new person only which list to read when it is part of WompLand', async () => {
    const { opmlWomp, readerWomp } = await addReaderWomps(ada);
    await ada.makePartOfWompLand(readerWomp);
    const setup = await ada.browser.open(readerWomp.address);
    assert.equal(setup.url.href, `${readerWomp.address}/setup`);
    assert.match(setup.body, /1\. Choose your list[\s\S]*You have no lists yet/);
    assert.doesNotMatch(setup.body, /connect/i);
    const reader = await ada.browser.submit(`${readerWomp.address}/setup/new-list`, {
      title: 'My feeds',
    });
    assert.match(reader.body, /id="posts"/);
    assert.match((await ada.browser.open(opmlWomp.address)).body, /My feeds/);
    assert.doesNotMatch((await ada.account()).body, /Connected apps/);
  });

  it('stays connected, unseen, for someone who connected before it was part of WompLand', async () => {
    const { readerWomp } = await addReaderWomps(ada);
    const { address } = readerWomp;
    await ada.agree(await ada.browser.open(`${address}/auth/connect?return_to=/setup`));
    await ada.browser.submit(`${address}/setup/new-list`, { title: 'My feeds' });
    assert.match((await ada.account()).body, /Connected apps/);
    await ada.makePartOfWompLand(readerWomp);
    assert.doesNotMatch((await ada.account()).body, /Connected apps/);
    const reader = await ada.browser.open(address);
    assert.equal(reader.url.href, `${address}/`);
    assert.doesNotMatch(reader.body, /stopped working/);
  });

  it('keeps a private list and its river to the person, and takes only the river away again', async () => {
    const { opmlWomp, riverWomp, readerWomp } = await addReaderWomps(ada);
    const { address } = readerWomp;
    await ada.agree(await ada.browser.open(`${address}/auth/connect?return_to=/setup`));

    const reader = await ada.browser.submit(`${address}/setup/new-list`, { title: 'My feeds' });
    assert.equal(reader.url.href, `${address}/`);
    assert.match(reader.body, /id="posts"/);
    const rivers = await ada.browser.open(riverWomp.address);
    assert.match(rivers.body, /My feeds[\s\S]*ReaderWomp/);
    const river = new URL(/href="([^"]*\/r\/ada\/[^"]+)"/.exec(rivers.body)![1]!, rivers.url);
    assert.match((await ada.browser.open(opmlWomp.address)).body, /My feeds/);
    const settings = await ada.browser.open(`${address}/settings`);
    const list = /at (http\S+\.opml)/.exec(settings.body)![1]!;
    for (const page of [list, river]) {
      assert.equal((await ada.browser.open(page)).status, 200);
      assert.equal((await new Browser().open(page)).status, 404);
    }

    await ada.browser.submit(`${address}/settings/unlink`, {});
    assert.doesNotMatch((await ada.browser.open(riverWomp.address)).body, /My feeds/);
    assert.match((await ada.browser.open(opmlWomp.address)).body, /My feeds/);
  });

  it('leads to the list in OpmlWomp, which leads back to the reader and the river', async () => {
    const { opmlWomp, riverWomp, readerWomp } = await addReaderWomps(ada);
    const { address } = readerWomp;
    await ada.agree(await ada.browser.open(`${address}/auth/connect?return_to=/setup`));
    const reader = await ada.browser.submit(`${address}/setup/new-list`, { title: 'My feeds' });
    const [, listPage] =
      /<a class="side-link" href="([^"]*)">(?:(?!<\/a>)[\s\S])*Manage feeds in OpmlWomp/.exec(
        reader.body,
      )!;
    assert.ok(listPage!.startsWith(`${opmlWomp.address}/lists/`));
    const list = await ada.browser.open(listPage!);
    assert.match(list.body, new RegExp(`href="${address}/"\\s*>Open in ReaderWomp<`));
    const [, river] = /href="([^"]*)"\s*>Open in RiverWomp: My feeds</.exec(list.body)!;
    assert.ok(river!.startsWith(`${riverWomp.address}/r/`));
    const riverPage = await ada.browser.open(river!);
    assert.equal(riverPage.status, 200);
    assert.match(riverPage.body, /My feeds/);

    await ada.browser.submit(`${address}/settings/unlink`, {});
    assert.doesNotMatch((await ada.browser.open(listPage!)).body, /Open in/);
  });

  it('has every post of a feed, as the script that compares them finds', async () => {
    const blog = await startBlog(ITEMS);
    try {
      const { opmlWomp, readerWomp } = await addReaderWomps(ada);
      // Opening it signs her in.
      await ada.browser.open(opmlWomp.address);
      const list = await ada.browser.submit(`${opmlWomp.address}/lists`, {
        title: 'My feeds',
        slug: 'my-feeds',
      });
      const { port } = blog.address() as AddressInfo;
      await ada.browser.submit(`${opmlWomp.address}${list.url.pathname}/find`, {
        address: `http://localhost:${port}/feed`,
      });
      const { address } = readerWomp;
      await ada.agree(await ada.browser.open(`${address}/auth/connect?return_to=/setup`));
      await ada.browser.submit(`${address}/setup/list`, { list: list.url.pathname.split('/')[2]! });
      const isThere = /5 posts in the feed and in ReaderWomp/;
      let comparison = await readerWomp.run('src/compare-feeds.ts');
      for (let tries = 0; tries < 60 && !isThere.test(comparison.output); tries++) {
        await delay(500);
        await ada.browser.submit(`${address}/refresh`, {});
        comparison = await readerWomp.run('src/compare-feeds.ts');
      }
      assert.match(comparison.output, isThere, comparison.errors);
      assert.doesNotMatch(comparison.output, /MISSING|EXTRA|NOT COMPARED/);
      assert.equal(comparison.exitCode, 0);
    } finally {
      blog.close();
      blog.closeAllConnections();
    }
  });

  it('has the posts of a feed as soon as an app adds it', async () => {
    const blog = await startSlowBlog(3, 100);
    const { app, stop } = await startReaderInAnApp();
    try {
      await app.addFeed(blog.feedUrl, 'Blogs');
      assert.equal(app.articles.size, 3);
    } finally {
      await stop();
      blog.stop();
    }
  });

  it('has what a feed published while it was not in the list, when an app adds it again', async () => {
    const blog = await startSlowBlog(3, 100);
    const { app, stop } = await startReaderInAnApp();
    try {
      const feed = await app.addFeed(blog.feedUrl, 'Blogs');
      await app.removeFeed(feed);
      blog.publish('New post');
      await app.addFeed(blog.feedUrl, 'Blogs');
      assert.equal(app.articles.size, 4);
    } finally {
      await stop();
      blog.stop();
    }
  });

  it('signs people in and says what is missing while OpmlWomp and RiverWomp are not there', async () => {
    const { address } = await ada.add('readerwomp', {
      OPMLWOMP_URL: await freeAddress(),
      RIVERWOMP_URL: await freeAddress(),
    });
    const setup = await ada.browser.open(`${address}/auth/connect?return_to=/setup`);
    assert.equal(setup.url.href, `${address}/setup?connect=not-allowed`);
    assert.match(setup.body, /OpmlWomp: read your lists[\s\S]*An admin of AuthWomp/);
  });
});
