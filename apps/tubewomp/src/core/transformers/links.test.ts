import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { htmlFixture, stubContext } from '../testing.ts';
import { linksTransformer } from './links.ts';

async function links(scope: string): Promise<unknown> {
  const html = {
    format: 'html',
    list: false,
    data: htmlFixture('blogroll.html', 'https://blogroll.example/'),
  } as const;
  const outputs = await linksTransformer.run({ in: html }, { scope }, stubContext({}));
  return outputs.out?.data;
}

describe('links transformer', () => {
  it('lists every http(s) link, resolved against <base>, once each, without fragments', async () => {
    assert.deepEqual(await links(''), [
      'https://blogroll.example/',
      'https://blogroll.example/about',
      'https://alice.example/',
      'https://bob.example/blog/',
      'https://blogroll.example/people/carol/',
      'https://dave.example/?ref=roll&x=1',
      'https://erin.example/',
      'https://footer.example/',
    ]);
  });

  it('keeps only links inside the CSS scope', async () => {
    assert.deepEqual(await links('ul.blogroll'), [
      'https://alice.example/',
      'https://bob.example/blog/',
      'https://blogroll.example/people/carol/',
    ]);
  });
});
