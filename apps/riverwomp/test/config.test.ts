import { describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config.ts';
import { openConfig } from './support/config.ts';

const SIGN_IN = {
  OIDC_ISSUER: 'https://auth.example',
  OIDC_CLIENT_ID: 'riverwomp',
  OIDC_CLIENT_SECRET: 'secret',
  APP_URL: 'https://river.example',
  SESSION_SECRET: 'x'.repeat(32),
};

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
  ])('rejects %s=0', (key) => {
    expect(() => openConfig({ [key]: '0' })).toThrow(key);
  });

  it('starts with a setting it no longer has, so an old .env still works', () => {
    expect(() => openConfig({ RIVER_MAX_AGE_HOURS: '0' })).not.toThrow();
  });

  it('allows FEED_RETENTION_DAYS=0, which deletes an unlisted feed at the next sweep', () => {
    expect(openConfig({ FEED_RETENTION_DAYS: '0' }).feedRetentionMs).toBe(0);
  });

  it('caps feeds at 4 MB by default, so parsing fits in a 512 MB container', () => {
    expect(openConfig().maxFeedBytes).toBe(4 * 1024 * 1024);
  });

  it('refuses to start without sign-in, so a lost .env does not open the app', () => {
    expect(() => loadConfig({})).toThrow('RIVERWOMP_OPEN=1');
    expect(() => loadConfig({ APP_URL: SIGN_IN.APP_URL })).toThrow('RIVERWOMP_OPEN=1');
  });

  it('refuses to start when only some of the sign-in variables are set, even when open', () => {
    const { OIDC_ISSUER: _missing, ...some } = SIGN_IN;
    expect(() => openConfig(some)).toThrow('OIDC_ISSUER');
  });

  it('keeps sign-in on when RIVERWOMP_OPEN=1 is set beside it', () => {
    expect(openConfig(SIGN_IN).signIn?.clientId).toBe('riverwomp');
  });

  it('takes push callbacks at the public APP_URL, and none on localhost', () => {
    expect(openConfig({ APP_URL: 'https://river.example/' }).publicUrl).toBe(
      'https://river.example',
    );
    expect(openConfig({ APP_URL: 'http://localhost:8789' }).publicUrl).toBeNull();
    expect(openConfig().publicUrl).toBeNull();
  });

  it.each(['APP_URL', 'TUBEWOMP_URL', 'OPMLWOMP_URL', 'READERWOMP_URL'])(
    'names %s when it is not a web address',
    (key) => {
      expect(() => openConfig({ [key]: 'tube.example' })).toThrow(key);
    },
  );

  it('asks each womp it knows for the names of a person’s lists', () => {
    expect(
      openConfig({
        OPMLWOMP_URL: 'https://opml.example',
        TUBEWOMP_URL: 'https://tube.example',
      }).listWomps,
    ).toEqual([
      { name: 'OpmlWomp', url: 'https://opml.example', scope: 'opmlwomp.titles.read' },
      { name: 'TubeWomp', url: 'https://tube.example', scope: 'tubewomp.titles.read' },
    ]);
  });

  it('knows ReaderWomp by its address, or by the client id it was given', () => {
    const READERWOMP_URL = 'https://reader.example/';
    expect(openConfig().riverMakers).toEqual([]);
    expect(openConfig({ READERWOMP_URL }).riverMakers).toEqual([
      { name: 'ReaderWomp', clientId: 'https://reader.example/auth/client.json' },
    ]);
    expect(openConfig({ READERWOMP_URL, READERWOMP_CLIENT_ID: 'aB3' }).riverMakers).toEqual([
      { name: 'ReaderWomp', clientId: 'aB3' },
    ]);
  });

  it('names itself to the servers it fetches from', () => {
    expect(openConfig().userAgent).toMatch(
      /^RiverWomp\/\d+\.\d+\.\d+ \(\+https:\/\/river\.wompland\.com\)$/,
    );
  });
});
