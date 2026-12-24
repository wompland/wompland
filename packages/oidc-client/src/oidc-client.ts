import type { AppScope, PersonScope } from '@wompland/domain';
import { log } from '@wompland/telemetry';
import type { Context, MiddlewareHandler } from 'hono';
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import type { JWTPayload } from 'jose';
import { decodeJwt } from 'jose';
import { z } from 'zod';
import type { OidcConfig } from './config.ts';
import { DOCUMENT_PATH } from './config.ts';
import type { Declared } from './declaration.ts';
import { Declaration } from './declaration.ts';
import type { Grant } from './destination.ts';
import { Destination, DestinationTokens } from './destination.ts';
import { noAccessPage, signedOutPage, signInExpiredPage, signInFailedPage } from './pages.ts';
import type { McpServer } from './mcp-server.ts';
import { mcpServerOf, metadataRoutes } from './mcp-server.ts';
import type { CodeRedemption, VerifiedTokens } from './provider.ts';
import { Provider } from './provider.ts';
import type { AgentCallerEnv, AppCallerEnv, PersonCallerEnv } from './received-token.ts';
import { ReceivedTokens } from './received-token.ts';
import { Rechecker } from './rechecker.ts';
import { safeReturnTo } from './return-to.ts';
import { Sealer } from './sealed.ts';
import { SessionFile } from './session-file.ts';
import type { Session, SignedInUser } from './session.ts';
import { sessionSchema } from './session.ts';

const SESSION_LIFETIME_SECONDS = 7 * 24 * 60 * 60;
const SIGN_IN_LIFETIME_SECONDS = 10 * 60;
/** How long the womp waits for the provider to answer a silent sign-in before it tries another. */
const SILENT_ANSWER_SECONDS = 5 * 60;
/**
 * How long the answer "not signed in" counts. Long enough to load the page that the person goes
 * back to, and so short that signing in at AuthWomp carries over to the womps.
 */
const SILENT_RETRY_SECONDS = 10;
/** How long the womp waits before it tries again to connect silently for the same person. */
const SILENT_CONNECT_RETRY_SECONDS = 60;
/** What OpenID Connect Core 3.1.2.6 has a provider answer when only a page of its own could help. */
const NEEDS_PERSON = ['login_required', 'consent_required', 'interaction_required'];

/** The Hono environment of routes behind `requireUser`, which sets `c.var.user`. */
export interface OidcEnv {
  Variables: { user: SignedInUser };
}

/** A person's lasting permission for the womp to act for them at other womps. */
export interface NewConnection extends Grant {
  /** Who gave it: the person signed in to the womp. */
  sub: string;
  /** What it allows, which is less than `connectionScopes` when an admin has not approved them all. */
  scopes: PersonScope[];
}

/**
 * Why a person came back without a new connection, in the query parameter `connect`:
 * - `cancelled`: they did not agree.
 * - `not-allowed`: AuthWomp does not let the womp have any of what it asks for, or keep connections.
 * - `other-person`: AuthWomp has someone else signed in than the person signed in to the womp.
 * - `needs-person`: nobody was asked, and AuthWomp wants to show them a page first. A link to
 *   `/auth/connect` leads there.
 * - `failed`: AuthWomp gave no usable answer.
 */
export type ConnectProblem = (typeof CONNECT_PROBLEMS)[number];

const CONNECT_PROBLEMS = [
  'cancelled',
  'not-allowed',
  'other-person',
  'needs-person',
  'failed',
] as const;

/** The problem in the address of the page that a person came back to, if there is one. */
export function connectProblemOf(c: Context): ConnectProblem | undefined {
  const value = c.req.query('connect');
  return CONNECT_PROBLEMS.find((problem) => problem === value);
}

export interface OidcClientOptions extends Declared {
  config: OidcConfig;
  /** Names this womp's cookies, such as `tubewomp`, so womps on one host keep apart. */
  cookiePrefix: string;
  /**
   * Signs in someone AuthWomp already knows when they open a page of the womp,
   * without asking, like Gmail does for a Google account. `routes` tries it for
   * every route registered after it. A route registered before `routes` tries
   * it only when it puts the client's `silentSignIn` middleware in front.
   */
  silentSignIn?: boolean;
  /** Stores a connection in place of the person's earlier one. Needed with `connectionScopes`. */
  keepConnection?: (connection: NewConnection) => void;
  fetch?: typeof fetch;
  now?: () => Date;
}

const storedSessionSchema = sessionSchema.extend({
  /**
   * The scopes at other womps that the womp needed at the sign-in, asked for and granted or not.
   * A cookie from before womps called each other has none.
   */
  wompScopes: z.string().default(''),
});
/** What the session cookie holds. */
type StoredSession = z.infer<typeof storedSessionSchema>;

const attemptSchema = z.object({
  state: z.string(),
  nonce: z.string(),
  codeVerifier: z.string(),
  returnTo: z.string(),
  /** Asked with `prompt=none`, so the provider shows no page. Without a code, a sign-in found nobody. */
  silent: z.boolean(),
  /** Connects the womp for the person signed in, instead of signing someone in. */
  connects: z.boolean().default(false),
  /** Asked with `prompt=consent`, for a refresh token that the sign-in just before did not give. */
  consents: z.boolean().default(false),
});
type SignInAttempt = z.infer<typeof attemptSchema>;

/**
 * Signs people in to a womp with the authorization code flow and PKCE, and
 * keeps who signed in in a sealed session cookie. Mount `routes` at the root,
 * then put `requireUser` in front of everything that needs a signed-in user.
 */
export class OidcClient {
  readonly routes: Hono<OidcEnv>;
  readonly #config: OidcConfig;
  readonly #provider: Provider;
  readonly #rechecker: Rechecker;
  readonly #receivedTokens: ReceivedTokens;
  readonly #destinationTokens: DestinationTokens;
  readonly #fetch: typeof fetch;
  readonly #declaration: Declaration;
  readonly #mcpServer: McpServer | undefined;
  readonly #sealer: Sealer;
  readonly #sessionCookie: string;
  readonly #signInCookie: string;
  /** While set, the womp makes no silent sign-in, so people stay signed out. */
  readonly #staySignedOutCookie: string;
  /** Holds whom the womp just tried to connect silently for, so that a failure is not tried for ever. */
  readonly #connectTriedCookie: string;
  readonly #signsInSilently: boolean;
  readonly #keepConnection: OidcClientOptions['keepConnection'];
  readonly #secure: boolean;
  readonly #now: () => Date;

  constructor(options: OidcClientOptions) {
    this.#config = options.config;
    this.#fetch = options.fetch ?? fetch;
    this.#now = options.now ?? (() => new Date());
    const seconds = () => this.#seconds();
    this.#provider = new Provider(options.config, this.#fetch, seconds);
    const { sessionsFile } = options.config;
    this.#rechecker = new Rechecker(
      this.#provider,
      seconds,
      sessionsFile === undefined ? undefined : new SessionFile(sessionsFile),
    );
    this.#receivedTokens = new ReceivedTokens(options.config, this.#provider.keys, this.#now);
    this.#destinationTokens = new DestinationTokens(this.#provider, seconds);
    this.#declaration = new Declaration(options);
    this.#mcpServer = mcpServerOf(options);
    this.#sealer = new Sealer(options.config.sessionSecret, this.#now);
    this.#sessionCookie = `${options.cookiePrefix}_session`;
    this.#signInCookie = `${options.cookiePrefix}_sign_in`;
    this.#staySignedOutCookie = `${options.cookiePrefix}_stay_signed_out`;
    this.#connectTriedCookie = `${options.cookiePrefix}_connect_tried`;
    this.#signsInSilently = options.silentSignIn ?? false;
    this.#keepConnection = options.keepConnection;
    this.#secure = options.config.appUrl.startsWith('https:');
    this.routes = this.#createRoutes();
  }

  /**
   * Lets a signed-in user through and sets `c.var.user`. Sends a page request
   * to sign in, and answers any other request 401. The provider decides who
   * may use the womp, at sign-in and at every recheck.
   */
  readonly requireUser: MiddlewareHandler<OidcEnv> = async (c, next) => {
    const session = await this.#currentSession(c);
    if (session === undefined) {
      if (!wantsPage(c)) return c.json({ error: 'Sign in to continue' }, 401);
      const returnTo = new URL(c.req.url).pathname + new URL(c.req.url).search;
      return c.redirect(`/auth/login?return_to=${encodeURIComponent(returnTo)}`);
    }
    c.set('user', userOf(session));
    await next();
  };

  /** The womp's public URL, with no trailing slash. */
  get appUrl(): string {
    return this.#config.appUrl;
  }

  /** Whether the request comes from someone the provider still lets use the womp. */
  async signedIn(c: Context): Promise<boolean> {
    return (await this.#currentSession(c)) !== undefined;
  }

  /**
   * Whether womps can call each other for the people who sign in here, as they can with AuthWomp.
   * With another provider, leave what needs that out of a page.
   */
  get connectsWomps(): boolean {
    return this.#provider.knowsWomps;
  }

  /** Lets through another womp that may do `scope` here for a person. Sets `c.var.caller`. */
  requirePersonToken(scope: PersonScope): MiddlewareHandler<PersonCallerEnv> {
    this.#declaration.requireOwnScope(scope);
    return this.#receivedTokens.requirePerson(scope);
  }

  /**
   * Guards the womp's MCP server. Lets an agent through that a person connected, and sets
   * `c.var.caller`. Any other gets an answer that tells it where to sign in.
   */
  requireAgentToken(): MiddlewareHandler<AgentCallerEnv> {
    if (this.#mcpServer === undefined) throw new Error('Name agentScopes to have an MCP server');
    for (const scope of this.#mcpServer.scopes) this.#declaration.requireOwnScope(scope);
    return this.#receivedTokens.requireAgent(this.#mcpServer);
  }

  /** Lets through another womp that may do `scope` here as itself. Sets `c.var.caller`. */
  requireAppToken(scope: AppScope): MiddlewareHandler<AppCallerEnv> {
    this.#declaration.requireOwnScope(scope);
    return this.#receivedTokens.requireApp(scope);
  }

  /**
   * What lets this womp act for the person signed in, with the scopes in `wompScopes`. Undefined
   * when nobody is, or when womps cannot call each other.
   */
  async signInGrant(c: Context): Promise<Grant | undefined> {
    const refreshToken = (await this.#currentSession(c))?.refreshToken;
    return refreshToken === undefined || !this.connectsWomps ? undefined : { refreshToken };
  }

  /**
   * Gets a connection for the person signed in without showing them anything, when their page load
   * needs one. Give its answer when there is one: the person comes back to `returnTo`, which is
   * this page unless named, with a connection or with a reason. Undefined when that was just
   * tried, so that the page says what is wrong instead of going round for ever.
   */
  async connectSilently(c: Context<OidcEnv>, returnTo?: string): Promise<Response | undefined> {
    const { sub } = c.var.user;
    const hasTried =
      connectProblemOf(c) !== undefined || getCookie(c, this.#connectTriedCookie) === sub;
    if (hasTried || !isNavigation(c) || !this.connectsWomps) return undefined;
    setCookie(c, this.#connectTriedCookie, sub, {
      ...this.#cookieOptions('/'),
      maxAge: SILENT_CONNECT_RETRY_SECONDS,
    });
    const url = new URL(c.req.url);
    try {
      return await this.#sendToProvider(
        c,
        {
          returnTo: safeReturnTo(returnTo ?? url.pathname + url.search),
          silent: true,
          connects: true,
        },
        sub,
      );
    } catch (error) {
      log.error('Could not reach the provider to connect', error);
      return undefined;
    }
  }

  /** Another womp to call. `address` comes from this womp's settings, because it is sent tokens. */
  destination(address: string): Destination {
    return new Destination(address, {
      declaration: this.#declaration,
      tokens: this.#destinationTokens,
      fetch: this.#fetch,
    });
  }

  #createRoutes(): Hono<OidcEnv> {
    const routes = new Hono<OidcEnv>();
    const document = this.#declaration.documentOf(this.#config, this.#provider.redirectUri);
    if (document !== undefined) routes.get(DOCUMENT_PATH, (c) => c.json(document));
    routes.get('/auth/login', (c) => this.#startSignIn(c));
    if (this.#keepConnection !== undefined) {
      routes.get('/auth/connect', this.requireUser, (c) => this.#startConnection(c));
    }
    routes.get('/auth/callback', (c) => this.#finishSignIn(c));
    routes.post('/auth/logout', csrf({ origin: this.#config.appUrl }), (c) => this.#signOut(c));
    routes.get('/auth/me', this.requireUser, (c) => c.json(c.var.user));
    routes.get('/auth/apps', (c) => this.#apps(c));
    routes.get('/auth/signed-out', (c) => c.html(signedOutPage()));
    if (this.#mcpServer !== undefined) routes.route('/', metadataRoutes(this.#mcpServer));
    routes.use('*', this.silentSignIn);
    return routes;
  }

  #startSignIn(c: Context): Promise<Response> {
    return this.#sendToProvider(c, {
      returnTo: safeReturnTo(c.req.query('return_to')),
    });
  }

  /** AuthWomp shows the person what the womp asks for, and they agree or not. */
  #startConnection(c: Context<OidcEnv>): Response | Promise<Response> {
    const returnTo = safeReturnTo(c.req.query('return_to'));
    if (!this.connectsWomps) return this.#goBackUnconnected(c, { returnTo }, 'not-allowed');
    return this.#sendToProvider(c, { returnTo, connects: true }, c.var.user.sub);
  }

  /**
   * Sends a page load with no session to AuthWomp once, to come back signed in
   * if AuthWomp knows the person. The stay-signed-out cookie, set before going,
   * makes the page load normally when they come back without a code. Lets
   * every request through when the womp was made without `silentSignIn`.
   */
  readonly silentSignIn: MiddlewareHandler = async (c, next) => {
    if (!this.#maySignInSilently(c) || (await this.#currentSession(c)) !== undefined) return next();
    this.#staySignedOut(c, SILENT_ANSWER_SECONDS);
    const url = new URL(c.req.url);
    return this.#sendToProvider(c, {
      returnTo: safeReturnTo(url.pathname + url.search),
      silent: true,
    });
  };

  #maySignInSilently(c: Context): boolean {
    return (
      this.#signsInSilently &&
      isPageLoad(c) &&
      !c.req.path.startsWith('/auth/') &&
      getCookie(c, this.#staySignedOutCookie) === undefined
    );
  }

  /** Keeps the womp from signing the person in silently, for `seconds` or else until the browser closes. */
  #staySignedOut(c: Context, seconds?: number): void {
    setCookie(c, this.#staySignedOutCookie, '1', {
      ...this.#cookieOptions('/'),
      ...(seconds === undefined ? {} : { maxAge: seconds }),
    });
  }

  /** `person` is whose connection it has to be, so that AuthWomp makes none for anyone else. */
  async #sendToProvider(
    c: Context,
    goal: Pick<SignInAttempt, 'returnTo'> &
      Partial<Pick<SignInAttempt, 'silent' | 'connects' | 'consents'>>,
    person?: string,
  ): Promise<Response> {
    const attempt: SignInAttempt = {
      state: randomToken(),
      nonce: randomToken(),
      codeVerifier: randomToken(),
      silent: false,
      connects: false,
      consents: false,
      ...goal,
    };
    const url = await this.#provider.authorizationUrl({
      scope: await this.#scopeFor(attempt),
      state: attempt.state,
      nonce: attempt.nonce,
      code_challenge: await s256(attempt.codeVerifier),
      ...(attempt.silent ? { prompt: 'none' } : {}),
      ...(attempt.consents ? { prompt: 'consent' } : {}),
      ...(person === undefined ? {} : { login_hint: person }),
    });
    setCookie(
      c,
      this.#attemptCookie(attempt.state),
      await this.#sealer.seal({ ...attempt }, SIGN_IN_LIFETIME_SECONDS),
      { ...this.#cookieOptions('/auth'), maxAge: SIGN_IN_LIFETIME_SECONDS },
    );
    return c.redirect(url);
  }

  async #scopeFor({ connects }: SignInAttempt): Promise<string> {
    const { connectScopes, signInScopes } = this.#declaration;
    if (connects) return this.#provider.scopeFor(connectScopes);
    return this.#provider.scopeFor([...signInScopes, ...(await this.#provider.lastingScopes())]);
  }

  /** One cookie per state, so sign-ins started in several tabs at once each finish. */
  #attemptCookie(state: string): string {
    return `${this.#signInCookie}_${state}`;
  }

  async #finishSignIn(c: Context): Promise<Response> {
    const { state, code, error } = c.req.query();
    if (state === undefined || !TOKEN_PATTERN.test(state)) return c.html(signInExpiredPage(), 400);
    const cookie = this.#attemptCookie(state);
    const attempt = parseAttempt(await this.#sealer.unseal(getCookie(c, cookie)));
    deleteCookie(c, cookie, this.#cookieOptions('/auth'));
    if (attempt === undefined || state !== attempt.state) return c.html(signInExpiredPage(), 400);
    if (attempt.connects) return this.#finishConnection(c, attempt, { code, error });
    if (code === undefined) {
      if (attempt.silent) return this.#goBackSignedOut(c, attempt);
      // The sign-in just before worked, so the person goes on with a short session.
      if (attempt.consents) return c.redirect(attempt.returnTo);
      if (error === 'access_denied') return c.html(noAccessPage(), 403);
      const message = `The sign-in service answered ${error ?? 'without a code'}.`;
      return c.html(signInFailedPage(message), 400);
    }
    const { codeVerifier, nonce } = attempt;
    const tokens = await this.#redeem({ code, codeVerifier, nonce });
    if (tokens === undefined) {
      if (attempt.silent) return this.#goBackSignedOut(c, attempt);
      const message = 'The sign-in service could not confirm who you are. Please try again.';
      return c.html(signInFailedPage(message), 502);
    }
    await this.#startSession(c, tokens);
    deleteCookie(c, this.#staySignedOutCookie, this.#cookieOptions('/'));
    if (await this.#needsConsent(attempt, tokens)) {
      return this.#sendToProvider(c, { returnTo: attempt.returnTo, consents: true });
    }
    return c.redirect(attempt.returnTo);
  }

  /**
   * Whether the provider gives a refresh token only once the person has agreed to that, which
   * OpenID Connect allows. Others would show their page for it at each sign-in, so it is asked for
   * only when there is no other way, and never of someone who did not start the sign-in.
   */
  async #needsConsent(
    { silent, consents }: SignInAttempt,
    { refreshToken }: VerifiedTokens,
  ): Promise<boolean> {
    if (silent || consents || refreshToken !== undefined) return false;
    return (await this.#provider.lastingScopes()).length > 0;
  }

  async #finishConnection(
    c: Context,
    attempt: SignInAttempt,
    answer: { code: string | undefined; error: string | undefined },
  ): Promise<Response> {
    const problem = await this.#connect(c, attempt, answer);
    if (problem === undefined) return c.redirect(attempt.returnTo);
    return this.#goBackUnconnected(c, attempt, problem);
  }

  #goBackUnconnected(
    c: Context,
    { returnTo }: Pick<SignInAttempt, 'returnTo'>,
    problem: ConnectProblem,
  ): Response {
    const url = new URL(returnTo, this.#config.appUrl);
    url.searchParams.set('connect', problem);
    return c.redirect(url.pathname + url.search);
  }

  /**
   * Keeps the connection, or says why there is none. The person who gave it has to be the one
   * signed in here, or someone could attach their connection to another person's account.
   */
  async #connect(
    c: Context,
    { codeVerifier, nonce, silent }: SignInAttempt,
    { code, error }: { code: string | undefined; error: string | undefined },
  ): Promise<ConnectProblem | undefined> {
    if (code === undefined) return problemWithoutCode(error, silent);
    const tokens = await this.#redeem({ code, codeVerifier, nonce });
    if (tokens === undefined) return 'failed';
    const { claims, refreshToken, scope = '' } = tokens;
    const session = await this.#currentSession(c);
    const { sub } = claims;
    if (sub === undefined || session === undefined || decodeJwt(session.idToken).sub !== sub) {
      return 'other-person';
    }
    const scopes = this.#declaration.connectionScopesIn(scope);
    if (scopes === undefined || refreshToken === undefined) return 'not-allowed';
    this.#keepConnection?.({ sub, refreshToken, scopes });
    return undefined;
  }

  /** Ends a silent sign-in that found nobody. The page loads as it is, instead of trying again. */
  #goBackSignedOut(c: Context, { returnTo }: SignInAttempt): Response {
    this.#staySignedOut(c, SILENT_RETRY_SECONDS);
    return c.redirect(returnTo);
  }

  async #startSession(c: Context, tokens: VerifiedTokens): Promise<void> {
    const { idToken, accessToken, refreshToken } = tokens;
    const now = this.#seconds();
    const user = await this.#userBeyond(tokens);
    const session: StoredSession = {
      idToken,
      // A cookie holds about 4 KB, and the access tokens of some providers take half of that.
      accessToken: (await this.#provider.listsApps()) ? accessToken : '',
      ...(refreshToken === undefined ? {} : { refreshToken }),
      ...(user === undefined ? {} : { user }),
      checkedAt: now,
      expiresAt: now + SESSION_LIFETIME_SECONDS,
      wompScopes: this.#declaration.wompScopes,
    };
    setCookie(
      c,
      this.#sessionCookie,
      await this.#sealer.seal({ ...session }, SESSION_LIFETIME_SECONDS),
      { ...this.#cookieOptions('/'), maxAge: SESSION_LIFETIME_SECONDS },
    );
  }

  /**
   * Who signed in, when the provider gives a name or username only at `/userinfo`. Undefined when
   * the ID token says all there is.
   */
  async #userBeyond({ claims, accessToken }: VerifiedTokens): Promise<SignedInUser | undefined> {
    const named = userFrom(claims);
    if (named.name !== undefined && named.username !== undefined) return undefined;
    const more = await this.#userinfo(accessToken);
    // An answer about someone else must not be used (OpenID Connect Core, section 5.3.2).
    if (more?.sub !== claims.sub) return undefined;
    const user = userFrom({ ...more, ...claims });
    return user.name === named.name && user.username === named.username ? undefined : user;
  }

  /** Someone whose name cannot be learned can still sign in. */
  async #userinfo(accessToken: string): Promise<JWTPayload | undefined> {
    try {
      return await this.#provider.userinfo(accessToken);
    } catch (error) {
      log.error('Could not ask the provider for the name of a person', error);
      return undefined;
    }
  }

  /** The tokens for the code, or undefined when the provider or its ID token fails us. */
  async #redeem(redemption: CodeRedemption): Promise<VerifiedTokens | undefined> {
    try {
      return await this.#provider.redeem(redemption);
    } catch (error) {
      log.error('Sign-in failed at the token endpoint', error);
      return undefined;
    }
  }

  /**
   * Ends the session here, then at the provider, which sends the person back
   * to /auth/signed-out. Ending only this session would not be enough: the
   * provider would sign them straight back in. When the provider cannot end
   * its session, silent sign-in stays off until the browser closes.
   */
  async #signOut(c: Context): Promise<Response> {
    const session = await this.#storedSession(c);
    if (session !== undefined) this.#rechecker.end(session);
    deleteCookie(c, this.#sessionCookie, this.#cookieOptions('/'));
    const endSessionUrl = await this.#endSessionUrl(session?.idToken);
    if (endSessionUrl === undefined) this.#staySignedOut(c);
    return c.redirect(endSessionUrl ?? '/auth/signed-out');
  }

  /** Undefined when the provider cannot sign people out, or cannot be reached to say how. */
  async #endSessionUrl(idToken: string | undefined): Promise<string | undefined> {
    try {
      return await this.#provider.endSessionUrl(idToken);
    } catch (error) {
      log.error('Could not reach the provider to sign out there', error);
      return undefined;
    }
  }

  /** The apps the person may use, for a menu. */
  async #apps(c: Context): Promise<Response> {
    const session = await this.#currentSession(c);
    if (session === undefined) return c.json({ error: 'Sign in to continue' }, 401);
    try {
      return c.json({ apps: await this.#provider.apps(session.accessToken) });
    } catch (error) {
      log.error('Could not get the list of apps', error);
      return c.json({ error: 'Could not get your apps' }, 502);
    }
  }

  /**
   * The session, while the provider still lets the person use the womp. One that
   * asked for other scopes than the womp needs now does not count, so that the
   * person signs in again. What was asked decides, not what was granted, or a
   * scope that is never granted would send them to sign in for ever.
   */
  async #currentSession(c: Context): Promise<Session | undefined> {
    const stored = await this.#storedSession(c);
    if (stored?.wompScopes !== this.#declaration.wompScopes) return undefined;
    return this.#rechecker.current(stored);
  }

  async #storedSession(c: Context): Promise<StoredSession | undefined> {
    return parseSession(await this.#sealer.unseal(getCookie(c, this.#sessionCookie)));
  }

  #seconds(): number {
    return Math.floor(this.#now().getTime() / 1000);
  }

  #cookieOptions(path: string) {
    return { httpOnly: true, sameSite: 'Lax', secure: this.#secure, path } as const;
  }
}

/**
 * A person's browser loading a page, not a prefetch. Crawlers, link unfurlers and
 * scripts send no `Sec-Fetch-*` headers, so they always get the page itself.
 */
function isPageLoad(c: Context): boolean {
  return c.req.method === 'GET' && isNavigation(c);
}

/** A page load, or a form that a person sent. A script cannot follow a redirect to the provider. */
function isNavigation(c: Context): boolean {
  return (
    c.req.header('sec-fetch-mode') === 'navigate' &&
    c.req.header('sec-fetch-dest') === 'document' &&
    c.req.header('sec-purpose') === undefined
  );
}

function problemWithoutCode(error: string | undefined, silent: boolean): ConnectProblem {
  if (error === 'account_selection_required') return 'other-person';
  if (NEEDS_PERSON.includes(error ?? '')) return 'needs-person';
  return error === 'access_denied' && !silent ? 'cancelled' : 'failed';
}

/** Browsers ask for HTML when they load a page; fetch calls from scripts do not. */
function wantsPage(c: Context): boolean {
  return c.req.method === 'GET' && (c.req.header('accept') ?? '').includes('text/html');
}

function userOf({ user, idToken }: Session): SignedInUser {
  return user ?? userFrom(decodeJwt(idToken));
}

function userFrom(claims: JWTPayload): SignedInUser {
  if (claims.sub === undefined) throw new Error('The claims have no sub');
  if (claims.iat === undefined) throw new Error('The claims have no iat');
  const user: SignedInUser = { sub: claims.sub, confirmedAt: claims.iat };
  for (const key of ['name', 'email', 'picture'] as const) {
    const value = claims[key];
    if (typeof value === 'string') user[key] = value;
  }
  const username = usernameIn(claims);
  if (username !== undefined) user.username = username;
  return user;
}

/**
 * The username in lowercase, as womps look it up. They put it in public addresses, so one that does
 * not fit there does not count, such as the email address that some providers give for it.
 */
function usernameIn({ preferred_username: claim }: JWTPayload): string | undefined {
  const username = typeof claim === 'string' ? claim.toLowerCase() : '';
  return /^[a-z0-9][\w.-]*$/.test(username) ? username : undefined;
}

function parseSession(payload: JWTPayload | undefined): StoredSession | undefined {
  const result = storedSessionSchema.safeParse(payload);
  return result.success ? result.data : undefined;
}

function parseAttempt(payload: JWTPayload | undefined): SignInAttempt | undefined {
  const result = attemptSchema.safeParse(payload);
  return result.success ? result.data : undefined;
}

/** What `randomToken` makes, so a state from the query is safe in a cookie name. */
const TOKEN_PATTERN = /^[\w-]{43}$/;

function randomToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

function base64url(bytes: Uint8Array): string {
  return bytes.toBase64({ alphabet: 'base64url', omitPadding: true });
}
