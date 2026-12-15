import type { Context } from 'hono';
import type { AuthorizationRequest } from '../core/authorize.ts';
import { parseAuthorizationRequest } from '../core/authorize.ts';
import { OAuthError } from '../core/errors.ts';
import { messagePage } from '../ui/layout.ts';
import type { AppDeps } from './app.ts';
import { userMayUse } from './apps.ts';
import type { CurrentSession, Sessions } from './session.ts';
import { continueAfterSignIn } from './account-steps.ts';

/** GET /authorize: sends a signed-in person back to the app with a code, or to sign in first. */
export function authorize(
  c: Context,
  deps: AppDeps,
  sessions: Sessions,
): Response | Promise<Response> {
  const url = new URL(c.req.url);
  const params = url.searchParams;
  let request: AuthorizationRequest;
  try {
    request = parseAuthorizationRequest(
      params,
      deps.store.clients.find(params.get('client_id') ?? ''),
    );
  } catch (error) {
    if (!(error instanceof OAuthError)) throw error;
    if (!error.redirectable) {
      return c.html(
        messagePage({ title: 'This sign-in link is not valid', message: error.message }),
        400,
      );
    }
    return c.redirect(redirectWithError(params, error));
  }
  const session = sessions.current(c);
  if (session === undefined) {
    return c.redirect(`/login?return_to=${encodeURIComponent(url.pathname + url.search)}`);
  }
  if (!userMayUse(deps, session.user, request.client)) {
    const message = `This account may not use ${request.client.name}.`;
    return c.redirect(redirectWithError(params, new OAuthError('access_denied', message, true)));
  }
  // No app gets a code for an account that is missing a username or email.
  const continuation = url.pathname + url.search;
  const next = continueAfterSignIn(deps, session.user, continuation);
  if (next !== continuation) return c.redirect(next);
  return c.redirect(issueCode(deps, request, session));
}

/** Only called for a redirectable error, whose redirect_uri is registered. */
function redirectWithError(params: URLSearchParams, error: OAuthError): string {
  return withParams(params.get('redirect_uri') ?? '', {
    error: error.code,
    error_description: error.message,
    state: params.get('state') ?? undefined,
  });
}

function issueCode(deps: AppDeps, request: AuthorizationRequest, session: CurrentSession): string {
  const grant = {
    clientId: request.client.id,
    userId: session.user.id,
    redirectUri: request.redirectUri,
    scopes: request.scopes,
    codeChallenge: request.codeChallenge,
    authTime: session.authTime,
  };
  const code = deps.store.grants.createCode(
    request.nonce === undefined ? grant : { ...grant, nonce: request.nonce },
  );
  return withParams(request.redirectUri, { code, state: request.state });
}

function withParams(uri: string, params: Record<string, string | undefined>): string {
  const url = new URL(uri);
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(name, value);
  }
  return url.toString();
}
