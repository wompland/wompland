import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import type { PinboardEntry } from '../src/pinboard.ts';
import { Lab, type Person } from './lab.ts';

let lab: Lab;
let ada: Person;

beforeEach(() => {
  lab = new Lab();
  ada = lab.person('ada');
});
afterEach(() => lab.stop());

const ENTRY: PinboardEntry = {
  href: 'https://example.com/one',
  description: 'One',
  extended: 'The first',
  meta: '',
  hash: '',
  time: '2015-03-04T05:06:07Z',
  shared: 'yes',
  toread: 'yes',
  tags: 'web Design',
};

const exported = async () =>
  (await (await ada.open('/tools/pinboard.json')).json()) as PinboardEntry[];

describe('a file of Pinboard', () => {
  it('comes out as it went in, but for what nobody else may see', async () => {
    const response = await ada.import([ENTRY]);
    assert.match(await response.text(), /Imported 1 pin/);
    const [entry] = await exported();
    const { meta: _, hash: __, ...rest } = entry ?? assert.fail('There is no pin');
    const { meta: _meta, hash: _hash, ...original } = ENTRY;
    assert.deepEqual(rest, { ...original, shared: 'no', tags: 'design web' });
  });

  it('adds nothing twice, and keeps the pin there is with the earlier date', async () => {
    await ada.save('one', { title: 'Mine' });
    await ada.import([ENTRY]);
    const response = await ada.import([{ ...ENTRY, time: '2020-01-01T00:00:00Z' }]);
    assert.match(await response.text(), /Imported 0 pins[^]*already had 1 pin/);
    const [entry, ...others] = await exported();
    assert.deepEqual(others, []);
    assert.equal(entry?.description, 'Mine');
    assert.equal(entry?.time, ENTRY.time);
  });

  it('can have entries that are no pins, which the page names', async () => {
    const script = { ...ENTRY, href: 'javascript:alert(1)' };
    const response = await ada.import([script, { nothing: true }, ENTRY]);
    const page = await response.text();
    assert.match(page, /Imported 1 pin/);
    assert.match(page, /javascript:alert\(1\): Enter a web address/);
    assert.match(page, /Bookmark 2: It has no address or no date/);
  });

  it('can have blank and long texts', async () => {
    const long = { ...ENTRY, description: '', extended: 'x'.repeat(5000) };
    await ada.import([long]);
    const [entry] = await exported();
    assert.equal(entry?.description, ENTRY.href);
    assert.equal(entry?.extended.length, 1000);
  });

  it('can have tags that PinWomp does not take as they are', async () => {
    await ada.import([{ ...ENTRY, tags: `tools,ops ${'x'.repeat(60)}` }]);
    const [entry] = await exported();
    assert.equal(entry?.tags, `ops tools ${'x'.repeat(50)}`);
  });

  it('is refused when it is something else', async () => {
    for (const content of ['<html>', '{}', '[]', '']) {
      assert.equal((await ada.import(content)).status, 400, content);
    }
  });
});
