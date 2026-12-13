import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { MIGRATIONS } from '../src/db/schema.ts';
import { openStore } from '../src/db/store.ts';

const LIST = 'https://lists.example/subscriptions.opml';
const LEGACY = 'https://legacy.example/feed.xml';
const TOKENED = 'https://tokened.example/feed.xml';
const XML_RPC = 'https://xmlrpc.example/feed.xml';
const NOW = '2026-11-12T00:00:00.000Z';
const LATER = '2026-11-22T00:00:00.000Z';
const ATTEMPTS = MIGRATIONS.findIndex((sql) => sql.includes('last_attempt_at')) + 1;

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'river-push-migration-'));
  path = join(dir, 'river.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A database as the release before the attempts column left it, with these rows. */
function storeBeforeAttempts(rows: [string, string, string, string][]): void {
  const store = openStore(path);
  store.lists.sync([LIST], NOW);
  store.lists.recordFetched(
    LIST,
    {
      head: {},
      outlines: [LEGACY, TOKENED, XML_RPC].map((xmlUrl) => ({ xmlUrl, title: xmlUrl })),
    },
    NOW,
  );
  store.close();
  const db = new DatabaseSync(path);
  db.exec('ALTER TABLE subscriptions DROP COLUMN last_attempt_at');
  db.exec(`DELETE FROM schema_migrations WHERE version = ${ATTEMPTS}`);
  const insert = db.prepare(
    `INSERT INTO subscriptions
       (resource_url, protocol, endpoint, topic, secret, when_confirmed, expires_at)
     VALUES (?, ?, 'https://hub.example/', ?, ?, ?, ?)`,
  );
  for (const [url, protocol, topic, secret] of rows)
    insert.run(url, protocol, topic, secret, NOW, LATER);
  db.close();
}

it('subscribes again a WebSub row from before callbacks carried a token', () => {
  storeBeforeAttempts([
    [LEGACY, 'websub', LEGACY, 'ab'.repeat(32)],
    [TOKENED, 'websub', TOKENED, `v2-${'cd'.repeat(32)}`],
  ]);
  const store = openStore(path);

  expect(store.subscriptions.get(LEGACY)).toMatchObject({
    whenConfirmed: null,
    expiresAt: null,
    lastAttemptAt: null,
  });
  expect(store.subscriptions.get(TOKENED)).toMatchObject({ whenConfirmed: NOW });
  store.close();
});

it('deletes a row that only recorded an unsupported cloud protocol', () => {
  storeBeforeAttempts([
    [XML_RPC, 'rsscloud', '', ''],
    [LIST, 'rsscloud', LIST, ''],
  ]);
  const store = openStore(path);

  expect(store.subscriptions.all().map((sub) => sub.resourceUrl)).toEqual([LIST]);
  store.close();
});
