import assert from 'node:assert/strict';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { OidcEnv } from '@wompland/oidc-client';
import { OidcClient } from '@wompland/oidc-client';
import { Hono } from 'hono';
import { blogrollPipe, chain, publish, source, transform } from '../core/pipe-fixtures.ts';
import type { PipeDraft } from '../core/pipe.ts';
import type { Run } from '../core/run.ts';
import { fixture, stubContext } from '../core/testing.ts';
import type { SignIn } from './app.ts';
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

const USER_AGENT = 'TubeWomp/1.2.3 (+https://tube.wompland.com)';

beforeEach(() => {
  store = new Store(':memory:');
  context = stubContext(pages);
  app = createApp({
    store,
    runner: new Runner({ store, fetch: context.fetch }),
    userAgent: USER_AGENT,
  });
});

afterEach(() => store.close());

/** Posts JSON as the admin does. */
function postJson(path: string, body?: unknown): Promise<Response> {
  const headers = { 'content-type': 'application/json' };
  const init = { method: 'POST', headers, body: body === undefined ? null : JSON.stringify(body) };
  return Promise.resolve(app.request(path, init));
}

async function createPipe(draft: PipeDraft): Promise<{ id: string }> {
  const response = await postJson('/api/pipes', draft);
  assert.equal(response.status, 201);
  return (await response.json()) as { id: string };
}

async function runPipe(id: string): Promise<Run> {
  const started = await postJson(`/api/pipes/${id}/runs`);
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

  it('says which blocks a run could start from, and starts one there', async () => {
    const draft = blogrollPipe();
    const pipe = await createPipe(draft);
    const starts = async (): Promise<unknown> =>
      (await postJson(`/api/pipes/${pipe.id}/starts`, draft)).json();
    const runFrom = (block: string) => postJson(`/api/pipes/${pipe.id}/runs?from=${block}`);
    assert.deepEqual(await starts(), ['src']);
    assert.equal((await runFrom('opml')).status, 409);
    assert.equal((await runFrom('nothing')).status, 404);
    await runPipe(pipe.id);
    assert.deepEqual(
      await starts(),
      draft.blocks.map((block) => block.id),
    );
    assert.equal((await runFrom('opml')).status, 202);
  });

  it('names the WebSub hub of a published OPML list, and of nothing else', async () => {
    const runner = new Runner({ store, fetch: context.fetch });
    const announcing = createApp({
      store,
      runner,
      userAgent: USER_AGENT,
      rssCloud: {
        pleaseNotifyUrl: 'https://cloud.example/pleaseNotify',
        linkHeader: (path) => `<https://cloud.example/websub>; rel="hub", <${path}>; rel="self"`,
        announceChange: () => {},
      },
    });
    const pipe = await createPipe(blogrollPipe());
    const page = await createPipe(
      chain(
        source('s', 'https://blogroll.example/'),
        transform('f', 'fetch'),
        publish('p', 'page'),
      ),
    );
    await runner.request(pipe.id, 'manual');
    await runner.request(page.id, 'manual');
    const first = await announcing.request('/p/local/blogroll.opml');
    const again = await announcing.request('/p/local/blogroll.opml', {
      headers: { 'if-none-match': first.headers.get('etag') ?? '' },
    });
    assert.equal(again.status, 304);
    for (const { headers } of [first, again]) {
      assert.equal(
        headers.get('link'),
        '<https://cloud.example/websub>; rel="hub", </p/local/blogroll.opml>; rel="self"',
      );
    }
    const other = await announcing.request('/p/local/page');
    assert.equal(other.status, 200);
    assert.equal(other.headers.get('link'), null);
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
    const response = await postJson('/api/pipes', blogrollPipe());
    assert.equal(response.status, 409);
  });

  it('rejects a body that is not a pipe', async () => {
    const response = await postJson('/api/pipes', { name: 'x' });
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
      userAgent: USER_AGENT,
    });
    assert.equal((await locked.request('/api/pipes')).status, 401);
    const page = await locked.request('/pipes', { headers: { accept: 'text/html' } });
    assert.equal(page.headers.get('location'), '/auth/login?return_to=%2Fpipes');
    assert.equal((await locked.request('/p/local/missing')).status, 404);
    assert.equal((await locked.request('/health')).status, 200);
    assert.equal((await locked.request('/shared/opml-lists')).status, 401);
    assert.equal((await locked.request('/favicon.svg')).status, 200);
    assert.equal((await locked.request('/horizontal.svg')).status, 401);
  });
});

/** Sign-in is tested in @wompland/oidc-client. Here the `x-person` header says who is asking. */
const headerSignIn: SignIn = {
  routes: new Hono<OidcEnv>(),
  requireUser: async (c, next) => {
    const sub = c.req.header('x-person');
    if (sub === undefined) return c.redirect('/auth/login');
    c.set('user', { sub, confirmedAt: 0 });
    await next();
  },
  signedIn: (c) => Promise.resolve(c.req.header('x-person') !== undefined),
  appUrl: 'https://tube.example',
  requirePersonToken: () => (c) => Promise.resolve(c.text('No', 401)),
};

describe('the homepage', () => {
  const withSignIn = () =>
    createApp({
      store,
      runner: new Runner({ store, fetch: context.fetch }),
      signIn: headerSignIn,
      adminDir: join(import.meta.dirname, '../admin'),
      userAgent: USER_AGENT,
    });

  it('tells a visitor who is not signed in what TubeWomp is, and how to sign in', async () => {
    const response = await withSignIn().request('/', { headers: { accept: 'text/html' } });
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.match(body, /turns web pages into feeds/);
    assert.match(body, /href="\/auth\/login\?return_to=%2F"/);
  });

  it('tells site owners how TubeWomp identifies itself and how to keep it out', async () => {
    const body = await (await withSignIn().request('/')).text();
    assert.ok(body.includes(USER_AGENT));
    assert.match(body, /User-agent: TubeWomp\s+Disallow: \//);
  });

  it('shows the admin to someone signed in', async () => {
    const response = await withSignIn().request('/', { headers: { 'x-person': 'user-ada' } });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<div id="root">/);
  });

  it('is the admin when sign-in is off', async () => {
    const open = createApp({
      store,
      runner: new Runner({ store, fetch: context.fetch }),
      adminDir: join(import.meta.dirname, '../admin'),
      userAgent: USER_AGENT,
    });
    assert.match(await (await open.request('/')).text(), /<div id="root">/);
  });
});

describe('requests from elsewhere', () => {
  const signedIn = () =>
    createApp({
      store,
      runner: new Runner({ store, fetch: context.fetch }),
      signIn: headerSignIn,
      userAgent: USER_AGENT,
    });
  /** What a page on another site can send without the browser asking TubeWomp first. */
  const postText = (origin: string) =>
    signedIn().request('/api/pipes', {
      method: 'POST',
      headers: { 'content-type': 'text/plain', 'x-person': 'user-ada', origin },
      body: JSON.stringify(blogrollPipe()),
    });

  it('cannot change pipes from another origin, also one beside TubeWomp', async () => {
    for (const origin of ['https://evil.example', 'https://other.tube.example', 'null']) {
      assert.equal((await postText(origin)).status, 403, origin);
    }
    assert.deepEqual(store.listAllPipes(), []);
  });

  it('can change pipes from the public address, which a proxy hides from the server', async () => {
    assert.equal((await postText(headerSignIn.appUrl)).status, 201);
  });

  it('are refused when too long, with an error the admin can show', async () => {
    const response = await postJson('/api/pipes', { name: 'x'.repeat(4 * 1024 * 1024) });
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { error: 'A pipe can be up to 4 MB.' });
  });
});

describe('security headers', () => {
  const withSignIn = () =>
    createApp({
      store,
      runner: new Runner({ store, fetch: context.fetch }),
      signIn: headerSignIn,
      adminDir: join(import.meta.dirname, '../admin'),
      userAgent: USER_AGENT,
    });
  const policyOf = (response: Response) => response.headers.get('content-security-policy') ?? '';

  it('forbid framing, sniffing and foreign scripts on the admin and the homepage', async () => {
    const admin = await withSignIn().request('/', { headers: { 'x-person': 'user-ada' } });
    const homepage = await withSignIn().request('/');
    for (const response of [admin, homepage]) {
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(response.headers.get('x-frame-options'), 'DENY');
      assert.match(policyOf(response), /script-src 'self'(;|$)/);
      assert.match(policyOf(response), /frame-ancestors 'none'/);
    }
  });

  it('allow the style of the homepage by a nonce that is new each time', async () => {
    const nonces = await Promise.all(
      [1, 2].map(async () => {
        const response = await withSignIn().request('/');
        const nonce = /<style nonce="([^"]+)">/.exec(await response.text())?.[1] ?? '';
        assert.ok(policyOf(response).includes(`style-src 'self' 'nonce-${nonce}'`));
        return nonce;
      }),
    );
    assert.notEqual(nonces[0], nonces[1]);
  });

  it('keep the scripts of a published page away from the admin', async () => {
    const pipe = await createPipe(
      chain(
        source('s', 'https://blogroll.example/'),
        transform('f', 'fetch'),
        publish('p', 'page'),
      ),
    );
    await runPipe(pipe.id);
    const response = await app.request('/p/local/page');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.match(policyOf(response), /^sandbox /);
    assert.doesNotMatch(policyOf(response), /allow-same-origin/);
  });

  it('leave the icon loadable by other womps', async () => {
    const icons = createApp({
      store,
      runner: new Runner({ store, fetch: context.fetch }),
      adminDir: join(import.meta.dirname, '../admin/public'),
      userAgent: USER_AGENT,
    });
    const response = await icons.request('/favicon.svg');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cross-origin-resource-policy'), null);
  });
});

describe('silent sign-in', () => {
  const ISSUER = 'https://auth.example';
  /** What a browser sends when the person opens a page. */
  const NAVIGATION = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
  const withSilentSignIn = () =>
    createApp({
      store,
      runner: new Runner({ store, fetch: context.fetch }),
      signIn: new OidcClient({
        config: {
          issuer: ISSUER,
          clientId: 'tubewomp',
          clientSecret: 'secret',
          appUrl: 'https://tube.example',
          sessionSecret: 'a session secret of at least 32 chars',
        },
        cookiePrefix: 'tubewomp',
        silentSignIn: true,
        fetch: () =>
          Promise.resolve(
            Response.json({
              issuer: ISSUER,
              authorization_endpoint: `${ISSUER}/authorize`,
              token_endpoint: `${ISSUER}/token`,
              jwks_uri: `${ISSUER}/jwks`,
            }),
          ),
      }),
      adminDir: join(import.meta.dirname, '../admin/public'),
      userAgent: USER_AGENT,
    });

  it('sends a browser opening the homepage to AuthWomp without showing anything', async () => {
    const response = await withSilentSignIn().request('/', { headers: NAVIGATION });
    assert.equal(response.status, 302);
    const authorize = new URL(response.headers.get('location') ?? '');
    assert.equal(authorize.origin + authorize.pathname, `${ISSUER}/authorize`);
    assert.equal(authorize.searchParams.get('prompt'), 'none');
  });

  it('shows the homepage to crawlers and link unfurlers', async () => {
    const response = await withSilentSignIn().request('/', { headers: { accept: 'text/html' } });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /turns web pages into feeds/);
  });

  it('never redirects published URLs, the icon, health checks or other womps', async () => {
    const app = withSilentSignIn();
    const statuses = await Promise.all(
      ['/p/ada/blogroll.opml', '/favicon.svg', '/health', '/shared/opml-lists'].map(
        async (path) => (await app.request(path, { headers: NAVIGATION })).status,
      ),
    );
    assert.deepEqual(statuses, [404, 200, 200, 401]);
  });
});
