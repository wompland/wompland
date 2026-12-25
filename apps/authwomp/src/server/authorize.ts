import type { Context } from 'hono';
import { isAgent, isAgentAddress } from '../core/agent.ts';
import type { AuthorizationRequest } from '../core/authorize.ts';
import { parseAuthorizationRequest } from '../core/authorize.ts';
import { InvalidDocumentError } from '../core/client-document.ts';
import type { OAuthErrorCode } from '../core/errors.ts';
import { OAuthError } from '../core/errors.ts';
import type { Client } from '../core/client.ts';
import { connectAgentPage } from '../ui/agents.ts';
import { connectPage } from '../ui/connections.ts';
import { messagePage } from '../ui/layout.ts';
import type { AppDeps } from './app.ts';
import { userMayUse } from './apps.ts';
import type { SilentSignInResult } from './metrics.ts';
import type { ClientId } from '../core/ids.ts';
import type { CurrentSession, Sessions } from './session.ts';
import { continueAfterSignIn } from './account-steps.ts';

/**
 * GET /authorize: sends a signed-in person back to the app with a code, or to
 * sign in first. With prompt=none it never shows a page: it answers the app
 * with a code or an error. An agent always gets a page.
 */
export function authorize(c: Context, deps: AppDeps, sessions: Sessions): Promise<Response> {
  return withValidRequest(c, deps, sessions, (request) => {
    const step = nextStep(deps, request, sessions.current(c), continuationOf(c));
    if (request.silent) deps.metrics.silentSignIn(request.client.id, silentResult(step));
    return answer(c, deps, request, step);
  });
}

/**
 * POST /authorize: the person's answer to the connect page. The request is in
 * the URL and is checked again, as if it had just arrived.
 */
export async function answerConnectPage(
  c: Context,
  deps: AppDeps,
  sessions: Sessions,
): Promise<Response> {
  const form = await c.req.parseBody();
  return withValidRequest(c, deps, sessions, (request) => {
    if (form['decision'] === 'cancel') {
      return c.redirect(errorRedirect(deps, request, 'access_denied', 'The person did not agree.'));
    }
    const step = nextStep(deps, request, sessions.current(c), continuationOf(c));
    if (step.kind !== 'connect') return answer(c, deps, request, step);
    // Since the page was shown, someone else may have signed in from another tab,
    // or an admin may have changed what the app can ask for.
    const agreed =
      form['decision'] === 'connect' &&
      form['user'] === step.session.user.id &&
      form['scopes'] === request.wompScopes.join(' ');
    if (!agreed) return answer(c, deps, request, step);
    keepClient(deps, request);
    return answer(c, deps, request, { ...step, kind: 'code' });
  });
}

function continuationOf(c: Context): string {
  const url = new URL(c.req.url);
  return url.pathname + url.search;
}

async function withValidRequest(
  c: Context,
  deps: AppDeps,
  sessions: Sessions,
  respond: (request: AuthorizationRequest) => Response | Promise<Response>,
): Promise<Response> {
  const params = new URL(c.req.url).searchParams;
  const id = params.get('client_id') ?? '';
  let client = deps.store.clients.find(id);
  // Anyone can publish an agent. So AuthWomp reads no document of one for a visitor who has not
  // signed in, and sends nobody to its site before they answered the page that names it.
  const isFromAgent = client === undefined ? isAgentAddress(id) : isAgent(client);
  let request: AuthorizationRequest;
  try {
    if (isFromAgent) {
      const session = sessions.current(c);
      if (session === undefined) return signInFirst(c);
      client ??= await deps.agentDocuments.introduce(id as ClientId, session.user.id);
    }
    request = parseAuthorizationRequest(params, client, deps.store.clients.list());
  } catch (error) {
    if (error instanceof InvalidDocumentError) {
      return invalidLink(c, `The agent at ${id} cannot be connected. ${error.message}`);
    }
    if (!(error instanceof OAuthError)) throw error;
    if (isFromAgent || !error.redirectable) return invalidLink(c, error.message);
    return c.redirect(redirectWithError(deps, params, error));
  }
  return respond(request);
}

function invalidLink(c: Context, message: string): Response | Promise<Response> {
  return c.html(messagePage({ title: 'This sign-in link is not valid', message }), 400);
}

function signInFirst(c: Context): Response {
  return c.redirect(`/login?return_to=${encodeURIComponent(continuationOf(c))}`);
}

/** Stores a new agent once someone agrees to it, so that a mere visit leaves nothing here. */
function keepClient({ store }: AppDeps, { client }: AuthorizationRequest): void {
  if (store.clients.find(client.id) === undefined) store.clients.create(client);
}

function answer(
  c: Context,
  deps: AppDeps,
  request: AuthorizationRequest,
  step: Step,
): Response | Promise<Response> {
  switch (step.kind) {
    case 'sign_in':
      if (request.silent) {
        return c.redirect(errorRedirect(deps, request, 'login_required', 'No one is signed in.'));
      }
      return signInFirst(c);
    case 'other_person': {
      const message = 'Someone else is signed in.';
      return c.redirect(errorRedirect(deps, request, 'account_selection_required', message));
    }
    case 'finish_account':
      if (request.silent) {
        const message = 'The account must be finished on AuthWomp first.';
        return c.redirect(errorRedirect(deps, request, 'interaction_required', message));
      }
      return c.redirect(step.location);
    case 'connect': {
      if (request.silent) {
        const message = 'The person must agree to the connection first.';
        return c.redirect(errorRedirect(deps, request, 'consent_required', message));
      }
      const { client, wompScopes, mcp, redirectUri } = request;
      const page = { user: step.session.user, wompScopes, action: continuationOf(c) };
      return c.html(
        mcp === undefined
          ? connectPage({ ...page, client })
          : connectAgentPage({ ...page, agent: client, mcp, redirectUri }),
      );
    }
    case 'denied': {
      const message = `This account may not use ${step.app.name}.`;
      if (request.mcp !== undefined) {
        return c.html(messagePage({ title: 'This agent cannot be connected', message }), 403);
      }
      return c.redirect(errorRedirect(deps, request, 'access_denied', message));
    }
    case 'code':
      return c.redirect(issueCode(deps, request, step.session));
  }
}

/** What /authorize does for a valid request, whether or not the person may be shown a page. */
type Step =
  | { kind: 'sign_in' }
  | { kind: 'other_person' }
  | { kind: 'finish_account'; location: string }
  | { kind: 'denied'; app: Client }
  | { kind: 'connect'; session: CurrentSession }
  | { kind: 'code'; session: CurrentSession };

function nextStep(
  deps: AppDeps,
  request: AuthorizationRequest,
  session: CurrentSession | undefined,
  continuation: string,
): Step {
  if (session === undefined) return { kind: 'sign_in' };
  const { connectsOnly = session.user.id } = request;
  if (connectsOnly !== session.user.id) return { kind: 'other_person' };
  const apps = request.mcp === undefined ? [request.client] : [request.client, request.mcp.womp];
  const app = apps.find((candidate) => !userMayUse(deps, session.user, candidate));
  if (app !== undefined) return { kind: 'denied', app };
  // No app gets a code for an account that is missing a username or email.
  const next = continueAfterSignIn(deps, session.user, continuation);
  if (next !== continuation) return { kind: 'finish_account', location: next };
  return { kind: mustAsk(request) ? 'connect' : 'code', session };
}

/** An agent is never part of WompLand, so it always asks. */
function mustAsk({ connects, mcp, client }: AuthorizationRequest): boolean {
  return connects && (mcp !== undefined || !client.isPartOfWompLand);
}

function silentResult(step: Step): SilentSignInResult {
  switch (step.kind) {
    case 'sign_in':
      return 'login_required';
    case 'other_person':
      return 'account_selection_required';
    case 'finish_account':
      return 'interaction_required';
    case 'connect':
      return 'consent_required';
    case 'denied':
      return 'access_denied';
    case 'code':
      return 'code';
  }
}

function errorRedirect(
  deps: AppDeps,
  request: AuthorizationRequest,
  code: OAuthErrorCode,
  description: string,
): string {
  return answerUrl(deps, request.redirectUri, {
    error: code,
    error_description: description,
    state: request.state,
  });
}

/** Only called for a redirectable error, whose redirect_uri is registered. */
function redirectWithError(deps: AppDeps, params: URLSearchParams, error: OAuthError): string {
  return answerUrl(deps, params.get('redirect_uri') ?? '', {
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
    connects: request.connects,
    codeChallenge: request.codeChallenge,
    authTime: session.authTime,
  };
  const code = deps.store.grants.createCode({
    ...grant,
    ...(request.nonce === undefined ? {} : { nonce: request.nonce }),
    ...(request.mcp === undefined ? {} : { resource: request.mcp.address }),
  });
  return answerUrl(deps, request.redirectUri, { code, state: request.state });
}

/** Where the browser takes an answer. Each says that it is from here (RFC 9207). */
function answerUrl(
  { issuer }: AppDeps,
  redirectUri: string,
  params: Record<string, string | undefined>,
): string {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries({ ...params, iss: issuer })) {
    if (value !== undefined) url.searchParams.set(name, value);
  }
  return url.toString();
}
