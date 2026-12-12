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

function pipe(slug: string): PipeDraft {
  return chain(source('s', 'https://a.example/'), transform('f', 'fetch'), publish('p', slug));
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

  it('refuses a slug someone else published without naming their pipe', async () => {
    await create('ada', 'shared');
    const response = await as('grace', '/api/pipes', {
      method: 'POST',
      body: JSON.stringify(pipe('shared')),
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: 'Slug "shared" is already taken' });
  });

  it('keeps every pipe in view for schedules and published URLs', async () => {
    await create('ada', 'ada-feed');
    await create('grace', 'grace-feed');
    assert.equal(store.listAllPipes().length, 2);
    assert.equal(store.findPipeBySlug('grace-feed')?.name, 'test');
  });
});

describe('a run that finishes after its pipe gave up a slug', () => {
  it("does not publish over the slug's new holder", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const base = stubContext({ 'https://a.example/': '<html></html>' }).fetch;
    const slowFetch: typeof fetch = async (...args) => {
      await gate;
      return base(...args);
    };
    const runner = new Runner({ store, fetch: slowFetch });
    const ada = ownerId('ada');
    const adas = store.createPipe(ada, pipe('shared'));
    const running = runner.request(adas.id, 'manual');
    store.updatePipe(ada, { ...adas, ...pipe('ada-new') });
    const graces = store.createPipe(ownerId('grace'), pipe('shared'));
    release();
    await running;
    assert.notEqual(store.findPublished('shared')?.pipeId, adas.id);
    assert.equal(store.findPipeBySlug('shared')?.id, graces.id);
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
});
