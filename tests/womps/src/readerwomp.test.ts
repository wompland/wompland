import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Operator } from './operator.ts';
import { freeAddress } from './running-app.ts';

let ada: Operator;

beforeEach(async () => {
  ada = await Operator.start();
});

afterEach(() => ada.stop());

describe('ReaderWomp', () => {
  it('connects, and makes a list in OpmlWomp for someone who has none', async () => {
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
    const reader = await ada.browser.submit(`${address}/setup/new-list`, { title: 'My feeds' });
    assert.equal(reader.url.href, `${address}/`);
    assert.match(reader.body, /My feeds/);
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
