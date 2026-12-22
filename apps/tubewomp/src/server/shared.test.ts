import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { Url } from '@wompland/domain';
import type { Hono } from 'hono';
import { formats } from '../core/formats/index.ts';
import { chain, publish, source } from '../core/pipe-fixtures.ts';
import type { SignIn } from './app.ts';
import { sharedRoutes } from './shared.ts';
import type { OwnerId } from './store.ts';
import { ownerId, Store } from './store.ts';

const ada = ownerId('id-ada');
const grace = ownerId('id-grace');

let store: Store;
let shared: Hono;

beforeEach(() => {
  store = new Store(':memory:');
  // Checking tokens is tested in @wompland/oidc-client; here one is `<scope> for <account id>`.
  const requirePersonTokenOrAccessToken: SignIn['requirePersonTokenOrAccessToken'] =
    (scope) => async (c, next) => {
      const [token, sub] = (c.req.header('authorization') ?? '').split(' for ');
      if (token !== `Bearer ${scope}` || sub === undefined) return c.text('No', 401);
      c.set('caller', { sub });
      return next();
    };
  shared = sharedRoutes(store, { appUrl: 'https://tube.example', requirePersonTokenOrAccessToken });
});

afterEach(() => store.close());

function publishBody(
  owner: OwnerId,
  slug: string,
  document: { contentType: string; body: string },
) {
  const pipe = store.createPipe(
    owner,
    chain(source('s', 'https://a.example/'), publish('p', slug)),
  );
  store.publish({ ...document, slug, pipeId: pipe.id, runId: 'r1', updatedAt: '2026-12-01' });
}

function opml(title: string) {
  const feedUrl = 'https://a.example/feed.xml' as Url;
  return {
    contentType: formats.opml.contentType,
    body: formats.opml.serialize({ title, subscriptions: [{ title: 'A', feedUrl }] }),
  };
}

const listsFor = (owner: OwnerId) =>
  shared.request('/opml-lists', {
    headers: { authorization: `Bearer tubewomp.titles.read for ${owner}` },
  });

describe('GET /shared/opml-lists', () => {
  it('lists the OPML the person has published, at its public URL', async () => {
    store.recordUsername(ada, 'ada', 1);
    publishBody(ada, 'blogroll', opml('Ada’s blogroll'));
    const response = await listsFor(ada);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), {
      lists: [
        { title: 'Ada’s blogroll', slug: 'blogroll', url: 'https://tube.example/p/ada/blogroll' },
      ],
    });
  });

  it('names a list with no title after its slug', async () => {
    publishBody(ada, 'blogroll', opml(''));
    const { lists } = (await (await listsFor(ada)).json()) as { lists: { title: string }[] };
    assert.equal(lists[0]?.title, 'blogroll');
  });

  it('leaves out other documents, and lists that other people published', async () => {
    publishBody(ada, 'feed', { contentType: formats.rss2.contentType, body: '<rss/>' });
    publishBody(grace, 'blogroll', opml('Grace’s blogroll'));
    assert.deepEqual(await (await listsFor(ada)).json(), { lists: [] });
  });

  it('answers 401 without a good token', async () => {
    assert.equal((await shared.request('/opml-lists')).status, 401);
  });
});
