import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { stubContext } from '../testing.ts';
import { opmlTransformer } from './opml.ts';

describe('opml transformer', () => {
  it('wraps subscriptions in a titled list', async () => {
    const subscriptions = [{ title: 'A', feedUrl: 'https://a.example/feed' }];
    const input = { format: 'subscription', list: true, data: subscriptions } as never;
    const outputs = await opmlTransformer.run({ in: input }, { title: 'Mine' }, stubContext({}));
    assert.deepEqual(outputs.out, {
      format: 'opml',
      list: false,
      data: { title: 'Mine', subscriptions },
    });
  });
});
