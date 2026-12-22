import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import type { createApp, SignIn } from '../../src/http/app.ts';

/**
 * Sign-in is tested in @wompland/oidc-client. Here the `x-person` header says who is
 * asking, as `<account id>` or `<account id> <username> <confirmed at>`.
 */
export const headerSignIn: SignIn = {
  routes: new Hono<OidcEnv>().get('/auth/login', (c) => c.text('Sign in')),
  requireUser: async (c, next) => {
    const [sub, username, confirmedAt] = (c.req.header('x-person') ?? '').split(' ');
    if (!sub) return c.redirect('/auth/login');
    c.set('user', { sub, confirmedAt: Number(confirmedAt ?? 0), ...(username && { username }) });
    await next();
  },
  silentSignIn: (_c, next) => next(),
  signedIn: (c) => Promise.resolve(Boolean(c.req.header('x-person'))),
  signInGrant: (c) => Promise.resolve({ refreshToken: c.req.header('x-person') ?? 'nobody' }),
  destination: (address) => ({
    forPerson:
      ({ refreshToken }, scope) =>
      (path, request) => {
        const headers = new Headers(request?.headers);
        headers.set('authorization', `Bearer ${scope} for ${refreshToken}`);
        return fetch(address + path, { ...request, headers });
      },
  }),
};

const ORIGIN = 'http://localhost';

/** Requests from one signed-in person's browser. */
export function browserOf(app: ReturnType<typeof createApp>['app'], person: string) {
  const headers = { 'x-person': person };
  return {
    get: (path: string) => app.request(path, { headers }),
    post: (path: string, form: Record<string, string> = {}, origin = ORIGIN) =>
      app.request(path, {
        method: 'POST',
        headers: { ...headers, origin },
        body: new URLSearchParams(form),
      }),
  };
}
