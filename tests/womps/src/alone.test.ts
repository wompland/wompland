import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { Page } from './browser.ts';
import { Browser } from './browser.ts';
import { Operator } from './operator.ts';

const OTHER_WOMPS = /(Opml|Tube|River|Reader|Pin)Womp/g;

let ada: Operator;

beforeEach(async () => {
  ada = await Operator.start();
});

afterEach(() => ada.stop());

function assertShown({ url, status, body }: Page, text: RegExp): void {
  assert.equal(status, 200, `${url.href} answered ${status}:\n${body}`);
  assert.match(body, text);
}

/** A page of a womp that runs alone has nothing to say about the others. */
function assertNamesOnly(womp: string, { body }: Page): void {
  assert.deepEqual([...new Set(body.match(OTHER_WOMPS))], [womp]);
}

/** The womps in the app menu, which leaves out AuthWomp's account page. */
async function wompsInMenu(address: string): Promise<string[]> {
  const { body } = await ada.browser.open(`${address}/auth/apps`);
  const { apps } = JSON.parse(body) as { apps: { name: string }[] };
  return apps.slice(1).map(({ name }) => name);
}

describe('a womp with AuthWomp and no other womp', () => {
  it('RiverWomp adds and shows a river', async () => {
    const { address } = await ada.run('riverwomp');
    assertNamesOnly('RiverWomp', await ada.browser.open(address));
    const form = await ada.browser.open(`${address}/rivers/new`);
    assertShown(form, /name="url"/);
    assertNamesOnly('RiverWomp', form);
    const river = { url: `${address}/no-list.opml`, slug: 'news', title: 'Morning news' };
    const home = await ada.browser.submit(`${address}/rivers`, river);
    assertShown(home, /Morning news/);
    assertNamesOnly('RiverWomp', home);
    assert.deepEqual(await wompsInMenu(address), ['RiverWomp']);
  });

  it('OpmlWomp makes a list and shows it', async () => {
    const { address } = await ada.run('opmlwomp');
    assertNamesOnly('OpmlWomp', await ada.browser.open(address));
    const list = await ada.browser.submit(`${address}/lists`, { title: 'Blogs', slug: 'blogs' });
    assertShown(list, /Blogs/);
    assertNamesOnly('OpmlWomp', list);
    assert.deepEqual(await wompsInMenu(address), ['OpmlWomp']);
  });

  it('PinWomp saves a pin, and tells agents where to sign in', async () => {
    const { address } = await ada.add('pinwomp');
    assertNamesOnly('PinWomp', await ada.browser.open(address));
    const pin = { url: 'https://example.com/', title: 'Example', tags: 'web' };
    const pins = await ada.browser.submit(`${address}/pins`, pin);
    assertShown(pins, /Example/);
    assertNamesOnly('PinWomp', pins);
    assertShown(await ada.browser.open(`${address}/tools`), new RegExp(`${address}/mcp`));
    const refusal = await fetch(`${address}/mcp`, { method: 'POST' });
    assert.equal(refusal.status, 401);
    const metadata = `${address}/.well-known/oauth-protected-resource/mcp`;
    assert.match(refusal.headers.get('www-authenticate') ?? '', new RegExp(metadata));
    assert.deepEqual(await wompsInMenu(address), ['PinWomp']);
  });

  it('TubeWomp signs in and lists pipes', async () => {
    const { address } = await ada.run('tubewomp');
    const homepage = await new Browser().open(address);
    assertShown(homepage, /Sign in/);
    assertNamesOnly('TubeWomp', homepage);
    const landing = await ada.browser.open(`${address}/auth/me`);
    assertShown(landing, /"username":"ada"|"name":"Ada"/);
    const pipes = await ada.browser.open(`${address}/api/pipes`);
    assertShown(pipes, /^[[{]/);
    assert.deepEqual(await wompsInMenu(address), ['TubeWomp']);
  });
});
