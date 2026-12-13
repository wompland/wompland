import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openStore, type Store } from '../src/db/store.ts';
import { parseWhitelist, WhitelistWatcher, type Whitelist } from '../src/whitelist.ts';

describe('parseWhitelist', () => {
  it('accepts entries, deriving a slug when none is given', () => {
    const whitelist = parseWhitelist(
      JSON.stringify([
        { url: 'https://public.andrewshell.org/pxlarea.opml' },
        {
          url: 'https://iheartrss.com/subscriptions.opml',
          slug: 'iheartrss',
          title: 'I ♥ RSS',
        },
      ]),
    );
    expect(whitelist.lists).toEqual([
      {
        url: 'https://public.andrewshell.org/pxlarea.opml',
        slug: 'public-andrewshell-org-pxlarea',
      },
      {
        url: 'https://iheartrss.com/subscriptions.opml',
        slug: 'iheartrss',
        title: 'I ♥ RSS',
      },
    ]);
    expect(whitelist.bySlug.get('iheartrss')?.url).toBe('https://iheartrss.com/subscriptions.opml');
  });

  it.each([
    ['not an array', '{}'],
    ['a bare URL string', '["https://a.example/x.opml"]'],
    ['the { lists } wrapper', '{"lists":["https://a.example/x.opml"]}'],
    ['a non-http url', '[{"url":"ftp://a.example/x.opml"}]'],
    ['a bad slug', '[{"url":"https://a.example/x.opml","slug":"Bad Slug"}]'],
    ['a duplicate url', '[{"url":"https://a.example/x.opml"},{"url":"https://a.example/x.opml"}]'],
  ])('rejects %s', (_name, text) => {
    expect(() => parseWhitelist(text)).toThrow();
  });
});

describe('WhitelistWatcher', () => {
  const VALID = '[{"url":"https://a.example/x.opml"}]';
  let dir: string;
  let store: Store;
  let logged: string[];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'river-whitelist-'));
    store = openStore(':memory:');
    logged = [];
  });

  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function boot(text: string | null): {
    watcher: WhitelistWatcher;
    changes: Whitelist[];
  } {
    const path = join(dir, 'whitelist.json');
    if (text === null) rmSync(path, { force: true });
    else writeFileSync(path, text);
    const changes: Whitelist[] = [];
    const watcher = new WhitelistWatcher({
      path,
      settings: store.settings,
      onChange: (next) => changes.push(next),
      log: (msg) => logged.push(msg),
    });
    watcher.start();
    watcher.close();
    return { watcher, changes };
  }

  it.each([
    ['invalid', '[not json'],
    ['missing', null],
  ])('serves the last good copy from the database when the file is %s at boot', (_name, text) => {
    boot(VALID);
    const { watcher, changes } = boot(text);
    expect(watcher.current().lists.map((l) => l.url)).toEqual(['https://a.example/x.opml']);
    expect(changes).toHaveLength(1);
    expect(logged.at(-1)).toMatch(/serving 1 list\(s\) from the last good copy/);
  });

  it('applies a valid file even when saving the copy fails', () => {
    const path = join(dir, 'whitelist.json');
    writeFileSync(path, VALID);
    const failingSettings = Object.assign(Object.create(store.settings), {
      set: () => {
        throw new Error('database is locked');
      },
    }) as typeof store.settings;
    const watcher = new WhitelistWatcher({
      path,
      settings: failingSettings,
      onChange: () => {},
      log: (msg) => logged.push(msg),
    });
    expect(() => watcher.start()).not.toThrow();
    watcher.close();
    expect(watcher.current().lists).toHaveLength(1);
    expect(logged.join('\n')).toMatch(/could not save.*database is locked/);
  });

  it('says it serves nothing when the file is invalid and no good copy was ever saved', () => {
    const { watcher } = boot('[not json');
    expect(watcher.current().lists).toEqual([]);
    expect(logged.join('\n')).not.toMatch(/keeping the last good copy/);
    expect(logged.at(-1)).toMatch(/no saved lists to fall back on, serving none/);
  });
});
