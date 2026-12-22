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
import type { Grant } from './destination.ts';
import { Destination, DestinationTokens } from './destination.ts';
import { noAccessPage, signedOutPage, signInExpiredPage, signInFailedPage } from './pages.ts';
import type { CodeRedemption, VerifiedTokens } from './provider.ts';
import { Provider } from './provider.ts';
import type { AppCallerEnv, PersonCaller, PersonCallerEnv } from './received-token.ts';
import { bearerToken, ReceivedTokens } from './received-token.ts';
import type { Session } from './rechecker.ts';
import { Rechecker, sessionFrom } from './rechecker.ts';
import { safeReturnTo } from './return-to.ts';
import { Sealer } from './sealed.ts';

const SESSION_LIFETIME_SECONDS = 7 * 24 * 60 * 60;
const SIGN_IN_LIFETIME_SECONDS = 10 * 60;
/** How long after a silent sign-in comes back empty-handed before the womp tries another. */
const SILENT_RETRY_SECONDS = 5 * 60;

/** Who is signed in, from the claims AuthWomp gives for the `openid profile email` scopes. */
export interface SignedInUser {
  /** The account id: the only claim to key on. */
  sub: string;
  /** When the provider last confirmed these claims, in seconds since the epoch. */
  confirmedAt: number;
  name?: string;
  /** Unique to this person, but they can change it, and someone else may then take it. */
  username?: string;
  email?: string;
  picture?: string;
}

/** The Hono environment of routes behind `requireUser`, which sets `c.var.user`. */
export interface OidcEnv {
  Variables: { user: SignedInUser };
}

export interface OidcClientOptions {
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
  /**
   * What the womp may do at other womps for the people who sign in to it. Someone
   * who signed in before this changed is signed in again when they load a page.
   */
  wompScopes?: PersonScope[];
  fetch?: typeof fetch;
  now?: () => Date;
}

/** What the session cookie holds. */
interface StoredSession extends Session {
  /** The scopes at other womps that the sign-in asked for, granted or not. */
  wompScopes: string;
}

const sessionSchema: z.ZodType<StoredSession, unknown> = z.object({
  idToken: z.string(),
  accessToken: z.string(),
  refreshToken: z.string().exactOptional(),
  checkedAt: z.number(),
  expiresAt: z.number(),
  // A cookie from before womps called each other has none.
  wompScopes: z.string().default(''),
});

const attemptSchema = z.object({
  state: z.string(),
  nonce: z.string(),
  codeVerifier: z.string(),
  returnTo: z.string(),
  /** Asked with `prompt=none`, so any answer but a code means "not signed in". */
  silent: z.boolean(),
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
  readonly #wompScopes: string;
  readonly #sealer: Sealer;
  readonly #sessionCookie: string;
  readonly #signInCookie: string;
  /** While set, the womp makes no silent sign-in, so people stay signed out. */
  readonly #staySignedOutCookie: string;
  readonly #signsInSilently: boolean;
  readonly #secure: boolean;
  readonly #now: () => Date;

  constructor(options: OidcClientOptions) {
    this.#config = options.config;
    this.#fetch = options.fetch ?? fetch;
    this.#now = options.now ?? (() => new Date());
    const seconds = () => this.#seconds();
    this.#provider = new Provider(options.config, this.#fetch, seconds);
    this.#rechecker = new Rechecker(this.#provider, seconds);
    this.#receivedTokens = new ReceivedTokens(options.config, this.#provider.keys, this.#now);
    this.#destinationTokens = new DestinationTokens(this.#provider, seconds);
    this.#wompScopes = (options.wompScopes ?? []).join(' ');
    this.#sealer = new Sealer(options.config.sessionSecret, this.#now);
    this.#sessionCookie = `${options.cookiePrefix}_session`;
    this.#signInCookie = `${options.cookiePrefix}_sign_in`;
    this.#staySignedOutCookie = `${options.cookiePrefix}_stay_signed_out`;
    this.#signsInSilently = options.silentSignIn ?? false;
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
    c.set('user', userFrom(decodeJwt(session.idToken)));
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

  /** The signed-in person's access token, for asking another womp on their behalf. */
  async accessToken(c: Context): Promise<string | undefined> {
    return (await this.#currentSession(c))?.accessToken;
  }

  /**
   * The account id (`sub`) of the person another womp is asking for, from the
   * access token it sent as a bearer token. Undefined when there is no good
   * one. Throws when the provider cannot say.
   */
  async bearerSubject(c: Context): Promise<string | undefined> {
    const token = bearerToken(c);
    return token === undefined ? undefined : this.#provider.subjectOf(token);
  }

  /** Lets through another womp that may do `scope` here for a person. Sets `c.var.caller`. */
  requirePersonToken(scope: PersonScope): MiddlewareHandler<PersonCallerEnv> {
    return this.#receivedTokens.requirePerson(scope);
  }

  /**
   * `requirePersonToken` while womps move to it. It also takes the access token of a
   * sign-in, and logs each one, so that the logs show when none is left.
   */
  requirePersonTokenOrAccessToken(scope: PersonScope): MiddlewareHandler<{
    Variables: { caller: Pick<PersonCaller, 'sub'> };
  }> {
    return async (c, next) => {
      const sub = holdsJwt(c) ? undefined : await this.bearerSubject(c);
      if (sub !== undefined) log.info(`Took the access token of a sign-in at ${c.req.path}`);
      const caller =
        sub === undefined ? await this.#receivedTokens.personCaller(c, scope) : { sub };
      if (caller instanceof Response) return caller;
      c.set('caller', caller);
      return next();
    };
  }

  /** Lets through another womp that may do `scope` here as itself. Sets `c.var.caller`. */
  requireAppToken(scope: AppScope): MiddlewareHandler<AppCallerEnv> {
    return this.#receivedTokens.requireApp(scope);
  }

  /** What lets this womp act for the person signed in, with the scopes in `wompScopes`. */
  async signInGrant(c: Context): Promise<Grant | undefined> {
    const refreshToken = (await this.#currentSession(c))?.refreshToken;
    return refreshToken === undefined ? undefined : { refreshToken };
  }

  /** Another womp to call. `address` comes from this womp's settings, because it is sent tokens. */
  destination(address: string): Destination {
    return new Destination(address, this.#destinationTokens, this.#fetch);
  }

  #createRoutes(): Hono<OidcEnv> {
    const routes = new Hono<OidcEnv>();
    routes.get('/auth/login', (c) => this.#startSignIn(c));
    routes.get('/auth/callback', (c) => this.#finishSignIn(c));
    routes.post('/auth/logout', csrf({ origin: this.#config.appUrl }), (c) => this.#signOut(c));
    routes.get('/auth/me', this.requireUser, (c) => c.json(c.var.user));
    routes.get('/auth/apps', (c) => this.#apps(c));
    routes.get('/auth/signed-out', (c) => c.html(signedOutPage()));
    routes.use('*', this.silentSignIn);
    return routes;
  }

  #startSignIn(c: Context): Promise<Response> {
    return this.#sendToProvider(c, {
      returnTo: safeReturnTo(c.req.query('return_to')),
      silent: false,
    });
  }

  /**
   * Sends a page load with no session to AuthWomp once, to come back signed in
   * if AuthWomp knows the person. The stay-signed-out cookie, set before going,
   * makes the page load normally when they come back without a code. Lets
   * every request through when the womp was made without `silentSignIn`.
   */
  readonly silentSignIn: MiddlewareHandler = async (c, next) => {
    if (!this.#maySignInSilently(c) || (await this.#currentSession(c)) !== undefined) return next();
    this.#staySignedOut(c, SILENT_RETRY_SECONDS);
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

  async #sendToProvider(
    c: Context,
    goal: Pick<SignInAttempt, 'returnTo' | 'silent'>,
  ): Promise<Response> {
    const attempt: SignInAttempt = {
      state: randomToken(),
      nonce: randomToken(),
      codeVerifier: randomToken(),
      ...goal,
    };
    const url = await this.#provider.authorizationUrl({
      scope: `openid profile email ${this.#wompScopes}`.trimEnd(),
      state: attempt.state,
      nonce: attempt.nonce,
      code_challenge: await s256(attempt.codeVerifier),
      ...(attempt.silent ? { prompt: 'none' } : {}),
    });
    setCookie(
      c,
      this.#attemptCookie(attempt.state),
      await this.#sealer.seal({ ...attempt }, SIGN_IN_LIFETIME_SECONDS),
      { ...this.#cookieOptions('/auth'), maxAge: SIGN_IN_LIFETIME_SECONDS },
    );
    return c.redirect(url);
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
    if (code === undefined) {
      if (attempt.silent) return c.redirect(attempt.returnTo);
      if (error === 'access_denied') return c.html(noAccessPage(), 403);
      const message = `The sign-in service answered ${error ?? 'without a code'}.`;
      return c.html(signInFailedPage(message), 400);
    }
    const { codeVerifier, nonce } = attempt;
    const tokens = await this.#redeem({ code, codeVerifier, nonce });
    if (tokens === undefined) {
      if (attempt.silent) return c.redirect(attempt.returnTo);
      const message = 'The sign-in service could not confirm who you are. Please try again.';
      return c.html(signInFailedPage(message), 502);
    }
    await this.#startSession(c, tokens);
    deleteCookie(c, this.#staySignedOutCookie, this.#cookieOptions('/'));
    return c.redirect(attempt.returnTo);
  }

  async #startSession(c: Context, tokens: VerifiedTokens): Promise<void> {
    const now = this.#seconds();
    const session: StoredSession = {
      ...sessionFrom(tokens, now, now + SESSION_LIFETIME_SECONDS),
      wompScopes: this.#wompScopes,
    };
    setCookie(
      c,
      this.#sessionCookie,
      await this.#sealer.seal({ ...session }, SESSION_LIFETIME_SECONDS),
      { ...this.#cookieOptions('/'), maxAge: SESSION_LIFETIME_SECONDS },
    );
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
   * provider would sign them straight back in. Silent sign-in stays off until
   * the browser closes, in case the provider does not end its own session.
   */
  async #signOut(c: Context): Promise<Response> {
    const idToken = (await this.#storedSession(c))?.idToken;
    deleteCookie(c, this.#sessionCookie, this.#cookieOptions('/'));
    this.#staySignedOut(c);
    return c.redirect((await this.#endSessionUrl(idToken)) ?? '/auth/signed-out');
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
    if (stored?.wompScopes !== this.#wompScopes) return undefined;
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
  return (
    c.req.method === 'GET' &&
    c.req.header('sec-fetch-mode') === 'navigate' &&
    c.req.header('sec-fetch-dest') === 'document' &&
    c.req.header('sec-purpose') === undefined
  );
}

/** Browsers ask for HTML when they load a page; fetch calls from scripts do not. */
function wantsPage(c: Context): boolean {
  return c.req.method === 'GET' && (c.req.header('accept') ?? '').includes('text/html');
}

function userFrom(claims: JWTPayload): SignedInUser {
  if (claims.sub === undefined) throw new Error('The claims have no sub');
  if (claims.iat === undefined) throw new Error('The claims have no iat');
  const user: SignedInUser = { sub: claims.sub, confirmedAt: claims.iat };
  for (const key of ['name', 'email', 'picture'] as const) {
    const value = claims[key];
    if (typeof value === 'string') user[key] = value;
  }
  const username = claims['preferred_username'];
  if (typeof username === 'string') user.username = username;
  return user;
}

/** Whether the bearer token is a JWT. The access token of a sign-in is random characters, with no dot. */
function holdsJwt(c: Context): boolean {
  return bearerToken(c)?.includes('.') ?? false;
}

function parseSession(payload: JWTPayload | undefined): StoredSession | undefined {
  const result = sessionSchema.safeParse(payload);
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
