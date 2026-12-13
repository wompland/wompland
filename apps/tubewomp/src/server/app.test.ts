import assert from 'node:assert/strict';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { OidcClient } from '@wompland/oidc-client';
import { blogrollPipe, chain, publish, source, transform } from '../core/pipe-fixtures.ts';
import type { PipeDraft } from '../core/pipe.ts';
import type { Run } from '../core/run.ts';
import { fixture, stubContext } from '../core/testing.ts';
import { createApp } from './app.ts';
import { Runner } from './runner.ts';
import { Store } from './store.ts';

const pages = {
  'https://blogroll.example/': fixture('blogroll.html'),
  'https://alice.example/': fixture('site-rss.html'),
  'https://alice.example/feed.xml': fixture('alice-feed.xml'),
  'https://bob.example/blog/': fixture('site-atom.html'),
};

let store: Store;
let context: ReturnType<typeof stubContext>;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  store = new Store(':memory:');
  context = stubContext(pages);
  app = createApp({ store, runner: new Runner({ store, fetch: context.fetch }) });
});

afterEach(() => store.close());

async function createPipe(draft: PipeDraft): Promise<{ id: string }> {
  const response = await app.request('/api/pipes', { method: 'POST', body: JSON.stringify(draft) });
  assert.equal(response.status, 201);
  return (await response.json()) as { id: string };
}

async function runPipe(id: string): Promise<Run> {
  const started = await app.request(`/api/pipes/${id}/runs`, { method: 'POST' });
  assert.equal(started.status, 202);
  while ((await (await app.request(`/api/pipes/${id}/run-progress`)).json()) !== null) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const [run] = (await (await app.request(`/api/pipes/${id}/runs?limit=1`)).json()) as Run[];
  assert.ok(run);
  return run;
}

describe('the TubeWomp server', () => {
  it('runs a pipe and serves its published OPML', async () => {
    const pipe = await createPipe(blogrollPipe());
    const run = await runPipe(pipe.id);
    assert.equal(run.status, 'succeeded');

    const response = await app.request('/p/local/blogroll.opml');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/x-opml; charset=utf-8');
    const body = await response.text();
    assert.match(
      body,
      /<outline type="rss" text="Alice Writes" title="Alice Writes" xmlUrl="https:\/\/alice.example\/feed.xml"/,
    );
  });

  it('lists the runs of a pipe, newest first', async () => {
    const pipe = await createPipe(blogrollPipe());
    const first = await runPipe(pipe.id);
    const second = await runPipe(pipe.id);
    const runs = (await (await app.request(`/api/pipes/${pipe.id}/runs`)).json()) as Run[];
    assert.deepEqual(
      runs.map((run) => run.id),
      [second.id, first.id],
    );
  });

  it('joins a run that is already in progress', async () => {
    const pipe = await createPipe(blogrollPipe());
    const [a, b] = await Promise.all([runPipe(pipe.id), runPipe(pipe.id)]);
    assert.equal(a.id, b.id);
  });

  it('reruns a stale result for a request trigger before serving it', async () => {
    const pipe = await createPipe({
      ...blogrollPipe(),
      triggers: [{ type: 'request', maxAgeSeconds: 0 }],
    });
    assert.equal((await app.request('/p/local/blogroll.opml')).status, 200);
    assert.equal((await app.request('/p/local/blogroll.opml')).status, 200);
    const runs = (await (await app.request(`/api/pipes/${pipe.id}/runs`)).json()) as Run[];
    assert.deepEqual(
      runs.map((run) => run.cause),
      ['request', 'request'],
    );
  });

  it("counts a request trigger's max age from the last run, not the last published body", async () => {
    const pipe = await createPipe({
      ...blogrollPipe(),
      triggers: [{ type: 'request', maxAgeSeconds: 3600 }],
    });
    await app.request('/p/local/blogroll.opml');
    const published = store.findPublished(pipe.id, 'blogroll.opml')!;
    store.publish({ ...published, updatedAt: '2020-01-01T00:00:00.000Z' });
    await app.request('/p/local/blogroll.opml');
    const runs = (await (await app.request(`/api/pipes/${pipe.id}/runs`)).json()) as Run[];
    assert.equal(runs.length, 1);
  });

  it('answers a request for a published body the client already has with 304', async () => {
    const pipe = await createPipe(blogrollPipe());
    await runPipe(pipe.id);
    const first = await app.request('/p/local/blogroll.opml');
    const etag = first.headers.get('etag')!;
    const lastModified = first.headers.get('last-modified')!;

    const byEtag = await app.request('/p/local/blogroll.opml', {
      headers: { 'if-none-match': etag },
    });
    assert.equal(byEtag.status, 304);
    assert.equal(await byEtag.text(), '');
    const byDate = await app.request('/p/local/blogroll.opml', {
      headers: { 'if-modified-since': lastModified },
    });
    assert.equal(byDate.status, 304);
    const stale = await app.request('/p/local/blogroll.opml', {
      headers: { 'if-none-match': '"old"' },
    });
    assert.equal(stale.status, 200);
  });

  it('serves nothing for a slug before the first run', async () => {
    await createPipe(blogrollPipe());
    assert.equal((await app.request('/p/local/blogroll.opml')).status, 404);
  });

  it('refuses a slug another pipe already publishes', async () => {
    await createPipe(blogrollPipe());
    const response = await app.request('/api/pipes', {
      method: 'POST',
      body: JSON.stringify(blogrollPipe()),
    });
    assert.equal(response.status, 409);
  });

  it('rejects a body that is not a pipe', async () => {
    const response = await app.request('/api/pipes', {
      method: 'POST',
      body: JSON.stringify({ name: 'x' }),
    });
    assert.equal(response.status, 400);
  });

  it('records why an invalid pipe could not run', async () => {
    const pipe = await createPipe(
      chain(source('s', 'https://a.example/'), transform('l', 'links'), publish('p', 'x')),
    );
    const run = await runPipe(pipe.id);
    assert.equal(run.status, 'failed');
    assert.match(run.error ?? '', /Cannot connect url to html/);
  });

  it('describes each transformer with a JSON Schema config form', async () => {
    const catalog = (await (await app.request('/api/transformers')).json()) as {
      id: string;
      configSchema: unknown;
    }[];
    const xpath = catalog.find((transformer) => transformer.id === 'xpath-links');
    assert.deepEqual((xpath?.configSchema as { required: string[] }).required, ['expression']);
  });

  it('needs a signed-in user when sign-in is on, except on published URLs and the icon', async () => {
    const signIn = new OidcClient({
      config: {
        issuer: 'https://auth.example',
        clientId: 'tubewomp',
        clientSecret: 'secret',
        appUrl: 'https://tube.example',
        sessionSecret: 'a session secret of at least 32 chars',
      },
      cookiePrefix: 'tubewomp',
    });
    const locked = createApp({
      store,
      runner: new Runner({ store, fetch: context.fetch }),
      signIn,
      adminDir: join(import.meta.dirname, '../admin/public'),
    });
    assert.equal((await locked.request('/api/pipes')).status, 401);
    const page = await locked.request('/', { headers: { accept: 'text/html' } });
    assert.equal(page.headers.get('location'), '/auth/login?return_to=%2F');
    assert.equal((await locked.request('/p/local/missing')).status, 404);
    assert.equal((await locked.request('/health')).status, 200);
    assert.equal((await locked.request('/shared/opml-lists')).status, 401);
    assert.equal((await locked.request('/favicon.svg')).status, 200);
    assert.equal((await locked.request('/horizontal.svg')).status, 401);
  });
});
