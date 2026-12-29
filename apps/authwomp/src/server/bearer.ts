import type { AppScope } from '@wompland/domain';
import type { Context } from 'hono';
import type { User } from '../core/account.ts';
import type { Client } from '../core/client.ts';
import type { AppDeps } from './app.ts';
import { appsFor, userMayUse } from './apps.ts';
import { claimsOf } from './claims.ts';
import type { TokenGrant } from './store/grants.ts';

/** /userinfo: the claims the token allows about the person. */
export function userinfo(c: Context, deps: AppDeps): Response {
  const bearer = bearerOf(c, deps);
  if (bearer === undefined) return invalidToken(c);
  const { user, grant } = bearer;
  c.header('Cache-Control', 'no-store');
  return c.json(claimsOf(deps.store, user, grant.scopes));
}

/** GET /apps: the person's account, then the apps they may use, so that every app can show the same menu. */
export function appMenu(c: Context, deps: AppDeps): Response {
  const bearer = bearerOf(c, deps);
  if (bearer === undefined) return invalidToken(c);
  const { user, grant } = bearer;
  const picture = grant.scopes.includes('profile') ? user.picture : undefined;
  c.header('Cache-Control', 'no-store');
  return c.json({
    apps: [
      {
        name: 'Account',
        url: `${deps.issuer}/account`,
        logo: picture ?? `${deps.issuer}/mark.svg`,
      },
      ...appsFor(deps.store, user),
    ],
  });
}

/** Who an access token stands for: the person, and the app it was issued to. */
export interface Bearer {
  user: User;
  client: Client;
  grant: TokenGrant;
}

/** The person an access token stands for, or undefined when it is no good or they lost the app. */
export function bearerOf(c: Context, deps: AppDeps): Bearer | undefined {
  const token = tokenIn(c);
  const grant = token === undefined ? undefined : deps.store.grants.findAccessToken(token);
  if (grant === undefined) return undefined;
  const user = deps.store.accounts.get(grant.userId);
  const client = deps.store.clients.get(grant.clientId);
  return userMayUse(deps, user, client) ? { user, client, grant } : undefined;
}

/**
 * The app that a token of its own for AuthWomp stands for, whose `sub` is the app itself. Undefined
 * when the token is no good, or when the app may not have `scope`, also when an admin took that
 * away after the token was made.
 */
export async function appBearerOf(
  c: Context,
  deps: AppDeps,
  scope: AppScope,
): Promise<Client | undefined> {
  const token = tokenIn(c);
  if (token === undefined) return undefined;
  const claims = await deps.signingKeys.claimsOfOwnAccessToken(token, deps.issuer);
  if (claims?.sub === undefined) return undefined;
  if (!String(claims['scope']).split(' ').includes(scope)) return undefined;
  const client = deps.store.clients.find(claims.sub);
  return client?.mayAskFor.includes(scope) === true ? client : undefined;
}

function tokenIn(c: Context): string | undefined {
  return /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '')?.[1];
}

export function invalidToken(c: Context): Response {
  c.header('WWW-Authenticate', 'Bearer error="invalid_token"');
  return c.json({ error: 'invalid_token', error_description: 'The access token is invalid.' }, 401);
}
