import assert from 'node:assert/strict';
import { afterEach, it, mock } from 'node:test';

import type { Url } from '@wompland/domain';
import type { Destination, FetchWithToken, WompRequest } from '@wompland/oidc-client';

import { wompNotifier } from '../src/sharing.ts';

const riverWomp = {
  name: 'RiverWomp',
  url: 'https://river.example' as Url,
  clientId: 'riverwomp',
};

afterEach(() => mock.restoreAll());

/** A notifier whose womp answers with `call`. */
const notifierTo = (call: FetchWithToken) =>
  wompNotifier(
    {
      appUrl: 'https://opml.example',
      destination: () => ({ asApp: () => call }) as unknown as Destination,
    },
    [riverWomp],
  );

it('sends a womp the address of the list, and nothing else', async () => {
  const sent = Promise.withResolvers<[string, WompRequest | undefined]>();
  const notify = notifierTo((path, request) => {
    sent.resolve([path, request]);
    return Promise.resolve(new Response(null, { status: 204 }));
  });
  notify(riverWomp, '/l/ann/blogs.opml');
  const [path, request] = await sent.promise;
  assert.equal(path, '/api/list-changes');
  assert.equal(request?.method, 'POST');
  assert.deepEqual(JSON.parse(request.body ?? ''), {
    url: 'https://opml.example/l/ann/blogs.opml',
  });
});

const failures: [string, FetchWithToken][] = [
  ['does not know the call', () => Promise.resolve(new Response('', { status: 404 }))],
  ['cannot be reached', () => Promise.reject(new TypeError('fetch failed'))],
];
for (const [what, call] of failures) {
  it(`only logs, without the address of the list, when a womp ${what}`, async () => {
    const warned = Promise.withResolvers<string>();
    mock.method(console, 'warn', (message: string) => warned.resolve(message));
    notifierTo(call)(riverWomp, '/l/ann/blogs.opml');
    const message = await warned.promise;
    assert.match(message, /Could not tell RiverWomp/);
    assert.doesNotMatch(message, /blogs/);
  });
}
