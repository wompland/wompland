import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { addressChanger } from '../src/content/media-address.ts';

const change = addressChanger({
  path: '/img/Old Boat (1).jpg',
  name: 'boat.jpg',
  hosts: new Set(['blog.example']),
});

describe('a new name in the addresses of a file', () => {
  for (const [before, after] of [
    ['![](/img/Old%20Boat%20(1).jpg)', '![](/img/boat.jpg)'],
    ['![](/img/Old%20Boat%20%281%29.jpg "Us")', '![](/img/boat.jpg "Us")'],
    ['![](</img/Old Boat \\(1\\).jpg>)', '![](</img/boat.jpg>)'],
    ['photo: /img/Old Boat (1).jpg\n', 'photo: /img/boat.jpg\n'],
    ['{"icon":"\\/img\\/Old Boat (1).jpg"}', '{"icon":"\\/img\\/boat.jpg"}'],
    ['../../img/Old%20Boat%20(1).jpg', '../../img/boat.jpg'],
    [
      'See https://Blog.example/img/Old%20Boat%20(1).jpg.',
      'See https://Blog.example/img/boat.jpg.',
    ],
    ['/img/Old%20Boat%20(1).jpg?w=2#x', '/img/boat.jpg?w=2#x'],
  ] as const) {
    it(`is in ${JSON.stringify(before)}`, () => assert.equal(change(before), after));
  }

  for (const text of [
    'https://other.example/img/Old%20Boat%20(1).jpg',
    '/big/img/Old%20Boat%20(1).jpg',
    '/img/Old%20Boat%20(1).jpg.png',
    '/img/Old%20Boat%20(1).jpgx',
    '/img/old%20boat%20(1).jpg',
  ]) {
    it(`is not in ${text}, which is another file`, () => assert.equal(change(text), text));
  }

  it('comes into a long text fast', () => {
    const start = performance.now();
    change('/img/'.repeat(50_000) + 'a'.repeat(250_000));
    assert.ok(performance.now() - start < 1000);
  });
});
