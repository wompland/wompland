import { describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config.ts';

describe('loadConfig', () => {
  it.each([
    'FETCH_CONCURRENCY',
    'FETCH_TIMEOUT_SECONDS',
    'MAX_FEED_MB',
    'OPML_TTL_MINUTES',
    'FEED_POLL_MINUTES',
    'PUSHED_FEED_POLL_MINUTES',
    'MAX_BACKOFF_HOURS',
    'ITEM_TTL_DAYS',
    'RIVER_MAX_ITEMS',
    'RIVER_MAX_AGE_HOURS',
  ])('rejects %s=0', (key) => {
    expect(() => loadConfig({ [key]: '0' })).toThrow(key);
  });

  it('allows FEED_RETENTION_DAYS=0, which deletes an unlisted feed at the next sweep', () => {
    expect(loadConfig({ FEED_RETENTION_DAYS: '0' }).feedRetentionMs).toBe(0);
  });

  it('caps feeds at 4 MB by default, so parsing fits in a 512 MB container', () => {
    expect(loadConfig({}).maxFeedBytes).toBe(4 * 1024 * 1024);
  });
});
