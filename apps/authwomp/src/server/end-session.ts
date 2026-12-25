import type { Context } from 'hono';
import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { z } from 'zod';
import { isAgent } from '../core/agent.ts';
import { isPostLogoutRedirect } from '../core/client.ts';
import type { ClientId, UserId } from '../core/ids.ts';
import type { EndSessionRequest } from '../ui/end-session.ts';
import { confirmSignOutPage } from '../ui/end-session.ts';
import { messagePage } from '../ui/layout.ts';
import type { AppDeps } from './app.ts';
import type { Sessions } from './session.ts';
import type { Session } from './store/sessions.ts';

/** What an app's ID token says about the person signing out. */
interface SignOutHint {
  userId: UserId;
  clientId: ClientId;
  /** The sign-in to AuthWomp that the app was opened with, when the token says when that was. */
  signIn?: Session;
}

const requestSchema = z.object({
  id_token_hint: z.string().optional(),
  client_id: z.string().optional(),
  post_logout_redirect_uri: z.string().optional(),
  state: z.string().optional(),
});

/**
 * OpenID Connect RP-Initiated Logout: an app sends the person here to sign
 * out of WompLand, and AuthWomp sends them back. When the app's
 * `id_token_hint` names the person signed in here, they are signed out at
 * once; otherwise AuthWomp asks first, so a link on another site cannot sign
 * people out.
 */
export function endSessionRoutes(deps: AppDeps, sessions: Sessions): Hono {
  const routes = new Hono();
  routes.get('/end-session', async (c) => {
    const params = requestSchema.parse(c.req.query());
    const hint = await hintFrom(deps, params);
    // The confirmation form carries no hint, so it carries the client the hint named.
    const request = { ...toRequest(params), clientId: params.client_id ?? hint?.clientId };
    const destination = afterSignOut(deps, request);
    if (destination === undefined) return invalidLink(c);
    // The app may have been opened with an earlier session than the one this browser has now.
    if (hint?.signIn !== undefined) deps.store.grants.revokeSignIn(hint.signIn);
    const session = sessions.current(c);
    if (session === undefined) return c.redirect(destination);
    if (hint?.userId !== session.user.id) {
      return c.html(confirmSignOutPage({ user: session.user, request }));
    }
    sessions.end(c);
    return c.redirect(destination);
  });

  routes.post('/end-session', csrf({ origin: new URL(deps.issuer).origin }), async (c) => {
    const request = toRequest(requestSchema.parse(await c.req.parseBody()));
    const destination = afterSignOut(deps, request);
    if (destination === undefined) return invalidLink(c);
    sessions.end(c);
    return c.redirect(destination);
  });
  return routes;
}

function toRequest(params: z.infer<typeof requestSchema>): EndSessionRequest {
  return {
    clientId: params.client_id,
    postLogoutRedirectUri: params.post_logout_redirect_uri,
    state: params.state,
  };
}

/**
 * Where to go once signed out: the app's page, with its state, or AuthWomp's
 * sign-in page. Undefined when the app named a page that is not its own.
 */
function afterSignOut(deps: AppDeps, request: EndSessionRequest): string | undefined {
  const uri = request.postLogoutRedirectUri;
  if (uri === undefined) return '/login';
  const { clientId } = request;
  const client = clientId === undefined ? undefined : deps.store.clients.find(clientId);
  // An agent signs nobody in. Anyone can publish one, so a sign-out never leads to its site.
  if (client === undefined || isAgent(client)) return undefined;
  if (!isPostLogoutRedirect(client, uri)) return undefined;
  const url = new URL(uri);
  if (request.state !== undefined) url.searchParams.set('state', request.state);
  return url.toString();
}

/**
 * Who the app says is signing out and which app it is, from an ID token
 * AuthWomp signed. Undefined when there is no such token, or it was issued
 * to a client other than the one named.
 */
async function hintFrom(
  deps: AppDeps,
  params: z.infer<typeof requestSchema>,
): Promise<SignOutHint | undefined> {
  if (params.id_token_hint === undefined) return undefined;
  const claims = await deps.signingKeys.claimsOfOwnIdToken(params.id_token_hint);
  if (claims?.iss !== deps.issuer || typeof claims.sub !== 'string') return undefined;
  if (typeof claims.aud !== 'string') return undefined;
  if (params.client_id !== undefined && params.client_id !== claims.aud) return undefined;
  const hint = { userId: claims.sub as UserId, clientId: claims.aud as ClientId };
  const authTime = claims['auth_time'];
  return typeof authTime === 'number'
    ? { ...hint, signIn: { userId: hint.userId, authTime } }
    : hint;
}

function invalidLink(c: Context): Response | Promise<Response> {
  return c.html(
    messagePage({
      title: 'This sign-out link is not valid',
      message: 'The app asked to return to a page that is not registered for it.',
    }),
    400,
  );
}
