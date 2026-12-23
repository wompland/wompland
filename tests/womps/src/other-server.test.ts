import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { Page } from './browser.ts';
import { Browser } from './browser.ts';
import type { WompName } from './operator.ts';
import { OtherServer, signInAt } from './other-server.ts';
import { freeAddress, RunningApp } from './running-app.ts';

/** A little longer than a womp trusts a session before it asks the server again. */
const UNTIL_NEXT_CHECK_MS = 5_500;
const OTHER_WOMPS = /(Opml|Tube|River|Reader|Auth)Womp/g;

/** Where the settings of a womp say that the others are. It counts the calls that it gets. */
async function otherWomps(t: TestContext) {
  const calls: string[] = [];
  const server = createServer((request, response) => {
    calls.push(request.url ?? '');
    response.writeHead(404).end();
  }).listen(0);
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  return { address: `http://localhost:${port}`, calls };
}

/** Runs a womp as someone does whose womps know each other's addresses, but not from AuthWomp. */
async function startWomp(t: TestContext, name: WompName) {
  const folder = await mkdtemp(join(tmpdir(), 'other-server-'));
  t.after(() => rm(folder, { recursive: true }));
  const [address, serverAddress] = [await freeAddress(), await freeAddress()];
  const server = await OtherServer.start(serverAddress, address);
  t.after(() => server.stop());
  const others = await otherWomps(t);
  const settings = {
    [`${name.toUpperCase()}_DB`]: join(folder, `${name}.db`),
    APP_URL: address,
    ...server.settings(serverAddress),
    ...(name !== 'opmlwomp' && { OPMLWOMP_URL: others.address }),
    ...(name === 'riverwomp' && { TUBEWOMP_URL: others.address }),
    ...((name === 'opmlwomp' || name === 'readerwomp') && { RIVERWOMP_URL: others.address }),
    ...(name === 'opmlwomp' && { RIVERWOMP_CLIENT_ID: 'riverwomp' }),
  };
  let app = await RunningApp.start(name, address, settings);
  t.after(() => app.stop());
  const restart = async () => {
    await app.stop();
    app = await RunningApp.start(name, address, settings);
  };
  return { address, server, others, restart, browser: new Browser() };
}

function assertShown({ url, status, body }: Page, text: RegExp): void {
  assert.equal(status, 200, `${url.href} answered ${status}:\n${body}`);
  assert.match(body, text);
}

function assertNamesOnly(names: string[], { body }: Page): void {
  assert.deepEqual([...new Set(body.match(OTHER_WOMPS))].sort(), names);
}

/** Signs ada in, and checks that she stays signed in while tokens end and the womp restarts. */
async function signInAndStay(t: TestContext, name: WompName) {
  const womp = await startWomp(t, name);
  const { address, server, restart, browser } = womp;
  const landing = await signInAt(browser, `${address}/auth/login`, 'ada');
  assert.equal(landing.url.origin, address);
  const assertSignedIn = async () =>
    assertShown(
      await browser.open(`${address}/auth/me`),
      /(?=.*"name":"ada at home")(?=.*"username":"ada")/,
    );
  await assertSignedIn();
  await delay(UNTIL_NEXT_CHECK_MS);
  await assertSignedIn();
  assert.equal(server.refreshes, 1);
  await restart();
  await delay(UNTIL_NEXT_CHECK_MS);
  await assertSignedIn();
  assert.equal(server.refreshes, 2);
  assert.doesNotMatch(server.askedScopes.join(' '), /womp/);
  return womp;
}

describe('a certified sign-in server that is not AuthWomp', { concurrency: true }, () => {
  it('signs people in to OpmlWomp, which offers to share a list with nobody', async (t) => {
    const { address, browser, others } = await signInAndStay(t, 'opmlwomp');
    const list = await browser.submit(`${address}/lists`, { title: 'Blogs', slug: 'blogs' });
    assertShown(list, /Blogs/);
    const hidden = await browser.submit(`${list.url.href}/private`, {});
    assertShown(hidden, /Only you can read this list/);
    for (const page of [list, hidden]) assertNamesOnly(['OpmlWomp'], page);
    assert.deepEqual(others.calls, []);
  });

  it('signs people in to RiverWomp, which offers no lists of other womps', async (t) => {
    const { address, browser, others } = await signInAndStay(t, 'riverwomp');
    const form = await browser.open(`${address}/rivers/new`);
    assertShown(form, /name="url"/);
    const river = { url: `${address}/no-list.opml`, slug: 'news', title: 'Morning news' };
    const home = await browser.submit(`${address}/rivers`, river);
    assertShown(home, /Morning news/);
    for (const page of [form, home]) assertNamesOnly(['RiverWomp'], page);
    assert.deepEqual(others.calls, []);
  });

  it('signs people in to TubeWomp', async (t) => {
    const { address, browser, others } = await signInAndStay(t, 'tubewomp');
    assertShown(await browser.open(`${address}/api/pipes`), /^[[{]/);
    const homepage = await new Browser().open(address);
    assertShown(homepage, /Sign in/);
    assertNamesOnly(['TubeWomp'], homepage);
    assert.deepEqual(others.calls, []);
  });

  it('signs people in to ReaderWomp, which says that it needs AuthWomp', async (t) => {
    const { address, browser, others } = await signInAndStay(t, 'readerwomp');
    for (const path of ['/', '/setup', '/settings']) {
      const page = await browser.open(address + path);
      assertShown(page, /ReaderWomp cannot work here/);
      assertNamesOnly(['AuthWomp', 'ReaderWomp'], page);
    }
    assert.deepEqual(others.calls, []);
  });
});
