import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Hono } from 'hono';
import { chain, publish, source, transform } from '../core/pipe-fixtures.ts';
import type { PipeDraft } from '../core/pipe.ts';
import { stubContext } from '../core/testing.ts';
import type { ApiEnv } from './api.ts';
import { apiRoutes } from './api.ts';
import { errorResponse } from './errors.ts';
import { publishedRoutes } from './published.ts';
import { Runner } from './runner.ts';
import { LOCAL_OWNER, ownerId, Store } from './store.ts';

let store: Store;
let api: Hono<ApiEnv>;

beforeEach(() => {
  store = new Store(':memory:');
  api = new Hono<ApiEnv>();
  api.onError(errorResponse);
  // Sign-in is tested in @wompland/oidc-client; here a header says who is asking.
  api.use(async (c, next) => {
    c.set('owner', ownerId(c.req.header('x-owner') ?? ''));
    await next();
  });
  api.route('/api', apiRoutes(store, new Runner({ store, fetch: stubContext({}).fetch })));
});

afterEach(() => store.close());

function pipe(slug: string, url = 'https://a.example/'): PipeDraft {
  return chain(source('s', url), transform('f', 'fetch'), publish('p', slug));
}

function as(owner: string, path: string, init: RequestInit = {}) {
  return api.request(path, {
    ...init,
    headers: { 'x-owner': owner, 'content-type': 'application/json', ...init.headers },
  });
}

async function create(owner: string, slug: string): Promise<{ id: string }> {
  const response = await as(owner, '/api/pipes', {
    method: 'POST',
    body: JSON.stringify(pipe(slug)),
  });
  assert.equal(response.status, 201);
  return (await response.json()) as { id: string };
}

describe('pipe owners', () => {
  it('lists only the pipes the person made', async () => {
    await create('ada', 'ada-feed');
    await create('grace', 'grace-feed');
    const listed = (await (await as('ada', '/api/pipes')).json()) as { name: string }[];
    assert.equal(listed.length, 1);
  });

  for (const [method, path] of [
    ['GET', ''],
    ['PUT', ''],
    ['DELETE', ''],
    ['GET', '/runs'],
    ['POST', '/runs'],
    ['GET', '/run-progress'],
    ['POST', '/stop'],
    ['GET', '/run-log'],
  ] as const) {
    it(`answers ${method} /api/pipes/:id${path} for someone else's pipe as if it did not exist`, async () => {
      const { id } = await create('ada', 'ada-feed');
      const response = await as('grace', `/api/pipes/${id}${path}`, {
        method,
        ...(method === 'PUT' ? { body: JSON.stringify(pipe('grace-feed')) } : {}),
      });
      assert.equal(response.status, 404);
      assert.equal(store.getPipe(id).name, 'test');
    });
  }

  it('lets two people publish the same slug, each under their own account id', async () => {
    const pages = {
      'https://ada.example/': '<html>Ada</html>',
      'https://grace.example/': '<html>Grace</html>',
    };
    const runner = new Runner({ store, fetch: stubContext(pages).fetch });
    const published = new Hono();
    published.route('/p', publishedRoutes(store, runner));
    const adas = store.createPipe(ownerId('ada'), pipe('feed', 'https://ada.example/'));
    const graces = store.createPipe(ownerId('grace'), pipe('feed', 'https://grace.example/'));
    await runner.request(adas.id, 'manual');
    await runner.request(graces.id, 'manual');
    assert.match(await (await published.request('/p/ada/feed')).text(), /Ada/);
    assert.match(await (await published.request('/p/grace/feed')).text(), /Grace/);
    assert.equal((await published.request('/p/nobody/feed')).status, 404);
  });

  it("refuses a slug the person's other pipe already publishes", async () => {
    await create('ada', 'feed');
    const response = await as('ada', '/api/pipes', {
      method: 'POST',
      body: JSON.stringify(pipe('feed')),
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
      error: 'Slug "feed" is already published by pipe "test"',
    });
  });

  it('says who is asking, for building published URLs', async () => {
    assert.deepEqual(await (await as('ada', '/api/me')).json(), { owner: 'ada' });
  });

  it('keeps every pipe in view for schedules', async () => {
    await create('ada', 'ada-feed');
    await create('grace', 'grace-feed');
    assert.equal(store.listAllPipes().length, 2);
  });
});

describe('a run that finishes after its pipe changed', () => {
  let release = () => {};
  let runner: Runner;

  beforeEach(() => {
    const gate = new Promise<void>((resolve) => (release = resolve));
    const base = stubContext({ 'https://a.example/': '<html></html>' }).fetch;
    const slowFetch: typeof fetch = async (...args) => {
      await gate;
      return base(...args);
    };
    runner = new Runner({ store, fetch: slowFetch });
  });

  it('does not publish a slug the pipe gave up', async () => {
    const ada = ownerId('ada');
    const first = store.createPipe(ada, pipe('feed'));
    const running = runner.request(first.id, 'manual');
    store.updatePipe(ada, { ...first, ...pipe('renamed') });
    const second = store.createPipe(ada, pipe('feed'));
    release();
    await running;
    assert.equal(store.findPublished(first.id, 'feed'), undefined);
    assert.equal(store.findPipeBySlug(ada, 'feed')?.id, second.id);
  });

  it('publishes nothing for a pipe deleted meanwhile', async () => {
    const ada = ownerId('ada');
    const doomed = store.createPipe(ada, pipe('feed'));
    const running = runner.request(doomed.id, 'manual');
    store.deletePipe(ada, doomed.id);
    release();
    await running;
    assert.equal(store.findPublished(doomed.id, 'feed'), undefined);
  });
});

describe('a database from before owners', () => {
  it('gives its pipes to the local owner', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'tubewomp-')), 'old.db');
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE pipes (id TEXT PRIMARY KEY, name TEXT NOT NULL, blocks TEXT NOT NULL,
      edges TEXT NOT NULL, triggers TEXT NOT NULL)`);
    old.prepare("INSERT INTO pipes VALUES ('p1', 'Old pipe', '[]', '[]', '[]')").run();
    old.close();
    const migrated = new Store(path);
    assert.deepEqual(
      migrated.listPipes(LOCAL_OWNER).map(({ name }) => name),
      ['Old pipe'],
    );
    migrated.close();
  });

  it('keeps the bodies published when slugs were unique across every pipe', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'tubewomp-')), 'old.db');
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE published (slug TEXT PRIMARY KEY, pipe_id TEXT NOT NULL,
      content_type TEXT NOT NULL, body TEXT NOT NULL, run_id TEXT NOT NULL,
      updated_at TEXT NOT NULL)`);
    old
      .prepare("INSERT INTO published VALUES ('feed', 'p1', 'text/plain', 'hello', 'r1', 'now')")
      .run();
    old.close();
    const migrated = new Store(path);
    assert.equal(migrated.findPublished('p1', 'feed')?.body, 'hello');
    migrated.close();
  });
});
