import { headerSignIn } from '@wompland/oidc-client/testing';
import type { ListUse } from '@wompland/domain';
import { beforeEach, describe, expect, it } from 'vitest';

import { openStore, type Store } from '../src/db/store.ts';
import { ownerId } from '../src/owner.ts';
import { openConfig } from './support/config.ts';
import { setup } from './support/http-app.ts';
import { draft } from './support/private-river.ts';

const LIST = 'https://opml.example/l/ada/blogs.opml';
const ada = ownerId('id-ada');

let store: Store;

beforeEach(() => {
  store = openStore(':memory:');
  store.usernames.recordUsername(ada, 'ada', 100);
});

function ask(env: Record<string, string>, scope = 'riverwomp.list-uses.read') {
  const config = openConfig({ APP_URL: 'https://river.example', ...env });
  const { app } = setup({ store, config, signIn: headerSignIn });
  const headers = { authorization: `Bearer ${scope} for id-ada` };
  return app.request('/shared/list-uses', { headers });
}

async function usesWith(env: Record<string, string>): Promise<ListUse[]> {
  const response = await ask(env);
  expect(response.status).toBe(200);
  return ((await response.json()) as { uses: ListUse[] }).uses;
}

describe('the lists a person has rivers of', () => {
  it('are those at OpmlWomp, with the person’s own rivers, private ones included', async () => {
    const blogs = { ...draft('blogs', LIST), title: 'Blogs' };
    const mine = { ...draft('mine', LIST, true), title: 'Mine' };
    for (const river of [blogs, mine, draft('else', 'https://else.example/x.opml')]) {
      store.rivers.create(ada, river);
    }
    store.rivers.create(ownerId('id-bob'), draft('bobs', LIST));
    expect(await usesWith({ OPMLWOMP_URL: 'https://opml.example' })).toEqual([
      { title: 'Blogs', url: 'https://river.example/r/ada/blogs/', list: { url: LIST } },
      { title: 'Mine', url: 'https://river.example/r/ada/mine/', list: { url: LIST } },
    ]);
  });

  it('are none when RiverWomp knows no OpmlWomp', async () => {
    store.rivers.create(ada, draft('blogs', LIST));
    expect(await usesWith({})).toEqual([]);
  });

  it('are told only to a womp that may ask', async () => {
    expect((await ask({}, 'riverwomp.rivers.read')).status).toBe(403);
  });
});
