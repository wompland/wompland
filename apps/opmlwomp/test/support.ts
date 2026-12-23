import type { Url } from '@wompland/domain';
import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import type { Discovery, FoundFeed } from '../src/discover/discover.ts';
import type { SignIn } from '../src/http/app.ts';

/**
 * Sign-in is tested in @wompland/oidc-client. Here the `x-person` header says who is
 * asking, as `<account id> <username> <confirmed at>`. A womp's token is
 * `Bearer <scopes> for <account id>`, and one of its own is `Bearer <scopes> from <client id>`.
 */
export const headerSignIn: SignIn = {
  routes: new Hono<OidcEnv>().get('/auth/login', (c) => c.text('Sign in')),
  requireUser: async (c, next) => {
    const [sub, username, confirmedAt] = (c.req.header('x-person') ?? '').split(' ');
    if (!sub) return c.redirect('/auth/login');
    c.set('user', { sub, confirmedAt: Number(confirmedAt ?? 0), ...(username && { username }) });
    await next();
  },
  requirePersonToken: (scope) => async (c, next) => {
    const [token, sub] = (c.req.header('authorization') ?? '').split(' for ');
    if (!token?.startsWith('Bearer ') || sub === undefined) return c.text('No', 401);
    if (!token.split(' ').includes(scope)) return c.text('Not that', 403);
    c.set('caller', { sub, clientId: 'riverwomp' });
    return next();
  },
  requireAppToken: (scope) => async (c, next) => {
    const [token, clientId] = (c.req.header('authorization') ?? '').split(' from ');
    if (!token?.startsWith('Bearer ') || clientId === undefined) return c.text('No', 401);
    if (!token.split(' ').includes(scope)) return c.text('Not that', 403);
    c.set('caller', { clientId });
    return next();
  },
  connectsWomps: true,
  signInGrant: (c) => {
    const [sub] = (c.req.header('x-person') ?? '').split(' ');
    return Promise.resolve(sub ? { refreshToken: sub } : undefined);
  },
  destination: (address) => ({
    forPerson:
      ({ refreshToken }, scope) =>
      (path, request) => {
        const headers = new Headers(request?.headers);
        headers.set('authorization', `Bearer ${scope} for ${refreshToken}`);
        return fetch(address + path, { ...request, headers });
      },
  }),
  signedIn: (c) => Promise.resolve(Boolean(c.req.header('x-person'))),
};

export const feed = (name: string): FoundFeed => ({
  format: 'RSS',
  title: `${name} & co`,
  feedUrl: `https://${name}.example/rss` as Url,
  siteUrl: `https://${name}.example/` as Url,
});

export const listAt = (url: string, title = 'V & co'): Discovery => ({
  kind: 'list',
  include: { title, url: url as Url },
});
