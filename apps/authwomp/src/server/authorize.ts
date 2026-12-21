import type { Context } from 'hono';
import type { AuthorizationRequest } from '../core/authorize.ts';
import { parseAuthorizationRequest } from '../core/authorize.ts';
import type { OAuthErrorCode } from '../core/errors.ts';
import { OAuthError } from '../core/errors.ts';
import { messagePage } from '../ui/layout.ts';
import type { AppDeps } from './app.ts';
import { userMayUse } from './apps.ts';
import type { SilentSignInResult } from './metrics.ts';
import type { CurrentSession, Sessions } from './session.ts';
import { continueAfterSignIn } from './account-steps.ts';

/**
 * GET /authorize: sends a signed-in person back to the app with a code, or to
 * sign in first. With prompt=none it never shows a page: it answers the app
 * with a code or an error.
 */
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
  const continuation = url.pathname + url.search;
  const step = nextStep(deps, request, sessions.current(c), continuation);
  if (request.silent) deps.metrics.silentSignIn(request.client.id, silentResult(step));
  switch (step.kind) {
    case 'sign_in':
      if (request.silent) {
        return c.redirect(errorRedirect(request, 'login_required', 'No one is signed in.'));
      }
      return c.redirect(`/login?return_to=${encodeURIComponent(continuation)}`);
    case 'finish_account':
      if (request.silent) {
        const message = 'The account must be finished on AuthWomp first.';
        return c.redirect(errorRedirect(request, 'interaction_required', message));
      }
      return c.redirect(step.location);
    case 'denied':
      return c.redirect(
        errorRedirect(request, 'access_denied', `This account may not use ${request.client.name}.`),
      );
    case 'code':
      return c.redirect(issueCode(deps, request, step.session));
  }
}

/** What /authorize does for a valid request, whether or not the person may be shown a page. */
type Step =
  | { kind: 'sign_in' }
  | { kind: 'finish_account'; location: string }
  | { kind: 'denied' }
  | { kind: 'code'; session: CurrentSession };

function nextStep(
  deps: AppDeps,
  request: AuthorizationRequest,
  session: CurrentSession | undefined,
  continuation: string,
): Step {
  if (session === undefined) return { kind: 'sign_in' };
  if (!userMayUse(deps, session.user, request.client)) return { kind: 'denied' };
  // No app gets a code for an account that is missing a username or email.
  const next = continueAfterSignIn(deps, session.user, continuation);
  if (next !== continuation) return { kind: 'finish_account', location: next };
  return { kind: 'code', session };
}

function silentResult(step: Step): SilentSignInResult {
  switch (step.kind) {
    case 'sign_in':
      return 'login_required';
    case 'finish_account':
      return 'interaction_required';
    case 'denied':
      return 'access_denied';
    case 'code':
      return 'code';
  }
}

function errorRedirect(
  request: AuthorizationRequest,
  code: OAuthErrorCode,
  description: string,
): string {
  return withParams(request.redirectUri, {
    error: code,
    error_description: description,
    state: request.state,
  });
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
    wompScopes: request.wompScopes,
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
