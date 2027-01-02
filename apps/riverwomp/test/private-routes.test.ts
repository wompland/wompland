import { headerSignIn } from '@wompland/oidc-client/testing';
import { log } from '@wompland/telemetry';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Store } from '../src/db/store.ts';
import { createPush } from '../src/push/index.ts';
import { openConfig } from './support/config.ts';
import { q, setup } from './support/http-app.ts';
import { CANARY, SECRET, seedPrivateRiver } from './support/private-river.ts';

/** Everything that is known to be private about Ada's river, and what stands for nothing. */
interface Asked {
  url: string;
  owner: string;
  slug: string;
  id: string;
}
const NOTHING: Asked = {
  url: 'https://nothing.example/none?key=s0',
  owner: 'ada',
  slug: 'none',
  id: '00000000-0000-4000-8000-000000000000',
};

/** Who asks, and may see none of it. */
const STRANGERS: Record<string, Record<string, string>> = {
  'someone who is not signed in': {},
  'someone else who is signed in': { 'x-person': 'id-bob bob 100', origin: 'http://localhost' },
  'a womp that asks for someone else': {
    authorization: 'Bearer riverwomp.rivers.read riverwomp.rivers.write for id-bob',
  },
};

/** What to put in each part of a route's path. */
const PARAMS: Record<string, (asked: Asked) => string> = {
  owner: ({ owner }) => owner,
  slug: ({ slug }) => slug,
  id: ({ id }) => id,
  token: () => 'token',
};

const form = (fields: Record<string, string>): RequestInit => ({
  body: new URLSearchParams(fields),
});
const json = (value: unknown): RequestInit => ({
  body: JSON.stringify(value),
  headers: { 'content-type': 'application/json' },
});

/** What to send to each route that takes a body. */
const BODIES: Record<string, (asked: Asked) => RequestInit> = {
  'POST /rsscloud': ({ url }) => form({ url }),
  'POST /websub/:id/:token': () => form({}),
  'POST /api/problems': ({ url }) => json({ urls: [url] }),
  // With a good address it makes the caller a river of their own: see rivers-api.test.ts.
  'POST /api/rivers': ({ url }) => json({ title: url }),
  'POST /api/rivers/:id/refresh': ({ url }) => json({ feedUrl: url }),
  'POST /api/list-changes': ({ url }) => json({ url }),
  'POST /rivers': ({ url }) => form({ url, slug: 'mine' }),
  'POST /rivers/:id': ({ url }) => form({ url, slug: 'mine' }),
  'POST /rivers/:id/delete': () => form({}),
  'DELETE /api/rivers/:id': () => ({}),
};

function appOver(store: Store) {
  const config = openConfig({ APP_URL: 'http://localhost', ALLOW_PRIVATE_NETWORKS: 'true' });
  const push = createPush({ store, config, log: () => {}, onNotify: () => {} });
  return setup({ store, config, push, signIn: headerSignIn }).app;
}

/** Every route of the app, as `<method> <path>`. A handler for any method is asked with GET. */
const ROUTES = [
  ...new Set(
    appOver(seedPrivateRiver().store).routes.map(
      ({ method, path }) => `${method === 'ALL' ? 'GET' : method} ${path}`,
    ),
  ),
];

function requestFor(route: string, asked: Asked): [path: string, init: RequestInit] {
  const [method = '', pattern = ''] = route.split(' ');
  const path = pattern
    .replace('*', `${asked.owner}/${asked.slug}/x`)
    .replace(/:(\w+)/g, (_, name: string) => {
      const value = PARAMS[name];
      if (value === undefined) throw new Error(`Add to PARAMS what is private in :${name}`);
      return q(value(asked));
    });
  if (method === 'GET') return [`${path}?url=${q(asked.url)}&challenge=c`, {}];
  const body = BODIES[route];
  if (body === undefined) throw new Error(`Add to BODIES what ${route} takes`);
  return [path, { method, ...body(asked) }];
}

/** What the Node server hands each request. This one asks for no upgrade, so `/_ws/` refuses it. */
const SERVER_ENV = { incoming: { headers: {} } };

/** Everything a stranger gets, with what they asked for taken out. */
async function answerTo(
  headers: Record<string, string>,
  route: string,
  asked: Asked,
): Promise<string> {
  const { store, riverId } = seedPrivateRiver();
  const [path, init] = requestFor(route, { ...asked, id: asked.id || riverId });
  const response = await appOver(store).request(
    path,
    { ...init, headers: { ...(init.headers as Record<string, string>), ...headers } },
    SERVER_ENV,
  );
  const text = JSON.stringify([response.status, [...response.headers], await response.text()]);
  store.close();
  return [asked.url, q(asked.url), asked.id || riverId, `/${asked.slug}/`].reduce(
    (rest, known) => rest.replaceAll(known, '<asked>'),
    text,
  );
}

/** Ids of rivers and bodies' hashes differ from one answer to the next. */
const steady = (answer: string) =>
  answer
    .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '<id>')
    .replace(/\["etag",[^\]]*\]/, '');

/** Hears of every route that crashes. Two crashes give the same answer, which would prove nothing. */
const crashes = vi.spyOn(log, 'error');
afterEach(() => crashes.mockClear());

// Pages say how long ago a list was checked, and the times are compared.
beforeAll(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date() }));
afterAll(() => vi.useRealTimers());

describe.each(Object.entries(STRANGERS))('to %s', (_who, headers) => {
  it.each(ROUTES)('%s answers for a private river as for none', async (route) => {
    const nothing = steady(await answerTo(headers, route, NOTHING));
    for (const url of Object.values(SECRET)) {
      const answer = steady(
        await answerTo(headers, route, { ...NOTHING, url, slug: 'mine', id: '' }),
      );
      expect(answer).toBe(nothing);
      expect(answer).not.toContain(CANARY);
      expect(answer).not.toContain('secret.example');
    }
    expect(crashes).not.toHaveBeenCalled();
  });
});
