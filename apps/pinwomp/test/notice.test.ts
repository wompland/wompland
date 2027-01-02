import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { Lab, type Person } from './lab.ts';

let lab: Lab;
let ada: Person;

beforeEach(() => {
  lab = new Lab();
  ada = lab.person('ada');
});
afterEach(() => lab.stop());

/** The page that a browser shows after `response`, with the cookie that came along. */
function follow(response: Response): Promise<Response> {
  const [cookie = ''] = (response.headers.get('set-cookie') ?? '').split(';');
  const headers = { 'x-person': 'ada', cookie };
  return lab.visit(response.headers.get('location') ?? '', { headers });
}

const addPin = () =>
  ada.submit('/pins', { url: 'https://example.com/', title: 'one', tags: 'js', readLater: 'on' });

describe('the notice after a change', () => {
  it('says what was done', async () => {
    const list = await (await follow(await addPin())).text();
    assert.match(list, /<title>Your pin is saved\. Your pins/);
    assert.match(list, /role="status">(\s|<[^>]*>)*Your pin is saved/);
    const pin = `/pins/${await ada.idOf('one')}`;
    for (const [path, fields, notice] of [
      [`${pin}/read`, {}, /The pin is marked as read/],
      ['/tags/merge', { sources: 'js', target: 'web' }, /The tags are replaced/],
      [`${pin}/delete`, {}, /The pin is deleted/],
    ] as const) {
      const response = await ada.submit(path, fields);
      assert.match(await (await follow(response)).text(), notice);
    }
  });

  it('is gone the next time', async () => {
    const list = await follow(await addPin());
    assert.match(list.headers.get('set-cookie') ?? '', /^pinwomp_notice=; Max-Age=0/);
  });

  it('is not there when nothing was done', async () => {
    assert.doesNotMatch(await ada.read('/pins'), /role="status"/);
  });
});
