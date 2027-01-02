import type { PersonScope } from '@wompland/domain';
import { Hono, type Context } from 'hono';

import type { Destination } from './destination.ts';
import type { OidcClient, OidcEnv } from './oidc-client.ts';

/** The parts of `OidcClient` that routes use. */
export type HeaderSignIn = Pick<
  OidcClient,
  | 'routes'
  | 'requireUser'
  | 'signedIn'
  | 'connectsWomps'
  | 'requirePersonToken'
  | 'requireAppToken'
  | 'requireAgentToken'
  | 'signInGrant'
  | 'connectSilently'
  | 'silentSignIn'
> & { destination: (address: string) => Pick<Destination, 'forPerson'> };

/**
 * Stands in for `OidcClient` in the tests of a womp, which then need no AuthWomp. It believes
 * what a request says:
 *
 * - `x-person: <account id> <username> <confirmed at>` is someone with a browser. Only the account
 *   id is needed.
 * - `authorization: Bearer <scopes> from <client id>` is a womp that calls as itself.
 * - `authorization: Bearer <scopes> for <account id>` is a womp that calls for a person. It is
 *   `another-womp` unless ` from <client id>` follows.
 * - `x-person` and `x-scopes: <scopes>` are an agent that the person connected.
 */
export const headerSignIn: HeaderSignIn = {
  routes: new Hono<OidcEnv>().get('/auth/login', (c) => c.text('Sign in')),
  requireUser: async (c, next) => {
    const person = personOf(c);
    if (person === undefined) return c.redirect('/auth/login');
    c.set('user', person);
    await next();
  },
  signedIn: (c) => Promise.resolve(personOf(c) !== undefined),
  connectsWomps: true,
  requirePersonToken: (scope) => async (c, next) => {
    const token = tokenOf(c);
    if (token === undefined) return c.text('No', 401);
    const { scopes, sub, clientId } = token;
    if (sub === undefined || !scopes.includes(scope)) return c.text('Not that', 403);
    c.set('caller', { sub, clientId });
    await next();
  },
  requireAppToken: (scope) => async (c, next) => {
    const token = tokenOf(c);
    if (token === undefined) return c.text('No', 401);
    const { scopes, sub, clientId } = token;
    if (sub !== undefined || !scopes.includes(scope)) return c.text('Not that', 403);
    c.set('caller', { clientId });
    await next();
  },
  requireAgentToken: () => async (c, next) => {
    const person = personOf(c);
    if (person === undefined) return c.text('Sign in', 401);
    const scopes = (c.req.header('x-scopes') ?? '').split(' ') as PersonScope[];
    c.set('caller', { sub: person.sub, clientId: 'https://claude.example/client.json', scopes });
    await next();
  },
  signInGrant: (c) => {
    const person = personOf(c);
    return Promise.resolve(person && { refreshToken: person.sub });
  },
  connectSilently: () => Promise.resolve(undefined),
  silentSignIn: (_c, next) => next(),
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

function personOf(c: Context): OidcEnv['Variables']['user'] | undefined {
  const [sub, username, confirmedAt = '0'] = (c.req.header('x-person') ?? '').split(' ');
  if (!sub) return undefined;
  return {
    sub,
    name: `${sub} Lovelace`,
    confirmedAt: Number(confirmedAt),
    ...(username && { username }),
  };
}

interface Token {
  scopes: string[];
  /** Undefined when the womp calls as itself. */
  sub: string | undefined;
  clientId: string;
}

/** Undefined without a token, and for one that names nobody, which is not good. */
function tokenOf(c: Context): Token | undefined {
  const text = c.req.header('authorization') ?? '';
  const [, scopes, sub, clientId] =
    /^Bearer (.+?)(?: for (\S+))?(?: from (\S+))?$/.exec(text) ?? [];
  if (scopes === undefined || (sub === undefined && clientId === undefined)) return undefined;
  return { scopes: scopes.split(' '), sub, clientId: clientId ?? 'another-womp' };
}
