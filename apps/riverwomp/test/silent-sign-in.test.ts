import { OidcClient } from '@wompland/oidc-client';
import { beforeEach, describe, expect, it } from 'vitest';

import { LIST, seed, setup } from './support/http-app.ts';

const ISSUER = 'https://auth.example';
/** What a browser sends when the person opens a page. */
const NAVIGATION = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };

let app: ReturnType<typeof setup>['app'];

beforeEach(() => {
  const signIn = new OidcClient({
    config: {
      issuer: ISSUER,
      clientId: 'riverwomp',
      clientSecret: 'secret',
      appUrl: 'https://river.example',
      sessionSecret: 'a session secret of at least 32 chars',
    },
    cookiePrefix: 'riverwomp',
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
  });
  ({ app } = setup({ store: seed(), signIn }));
});

describe('silent sign-in', () => {
  it('sends a browser opening the homepage to AuthWomp without showing anything', async () => {
    const res = await app.request('/', { headers: NAVIGATION });
    expect(res.status).toBe(302);
    const authorize = new URL(res.headers.get('location') ?? '');
    expect(authorize.origin + authorize.pathname).toBe(`${ISSUER}/authorize`);
    expect(authorize.searchParams.get('prompt')).toBe('none');
  });

  it('shows the homepage to crawlers and link unfurlers', async () => {
    const res = await app.request('/', { headers: { accept: 'text/html' } });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('river-of-news feed reader');
  });

  it.each([
    '/healthz',
    '/r/local/',
    '/r/local/example/',
    '/r/local/example/blogroll',
    '/r/local/example/river.json',
    '/static/client/river-river.js',
    `/api/river?url=${encodeURIComponent(LIST)}`,
  ])('never redirects %s', async (path) => {
    expect((await app.request(path, { headers: NAVIGATION })).status).toBe(200);
  });

  it('never redirects a public address that shows nothing', async () => {
    expect((await app.request('/r/nobody/nope/', { headers: NAVIGATION })).status).toBe(404);
  });
});
