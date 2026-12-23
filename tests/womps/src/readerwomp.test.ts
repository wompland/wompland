import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Browser } from './browser.ts';
import { Operator } from './operator.ts';
import { freeAddress } from './running-app.ts';

let ada: Operator;

beforeEach(async () => {
  ada = await Operator.start();
});

afterEach(() => ada.stop());

describe('ReaderWomp', () => {
  it('connects, makes a list for someone who has none, and says what is missing without RiverWomp', async () => {
    const opmlWomp = await ada.add('opmlwomp');
    const { address } = await ada.add('readerwomp', {
      OPMLWOMP_URL: opmlWomp.address,
      RIVERWOMP_URL: await freeAddress(),
    });
    const setup = await ada.browser.open(address);
    assert.equal(setup.url.href, `${address}/setup`);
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

  it('keeps a private list and its river to the person, and takes only the river away again', async () => {
    const riverAddress = await freeAddress();
    const opmlWomp = await ada.add('opmlwomp', {
      RIVERWOMP_URL: riverAddress,
      RIVERWOMP_CLIENT_ID: `${riverAddress}/auth/client.json`,
    });
    const readerAddress = await freeAddress();
    const riverWomp = await ada.add('riverwomp', {
      APP_URL: riverAddress,
      OPMLWOMP_URL: opmlWomp.address,
      READERWOMP_URL: readerAddress,
      // The womps of a test are on this machine.
      ALLOW_PRIVATE_NETWORKS: 'true',
    });
    const { address } = await ada.add('readerwomp', {
      APP_URL: readerAddress,
      OPMLWOMP_URL: opmlWomp.address,
      RIVERWOMP_URL: riverWomp.address,
    });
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
