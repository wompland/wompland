import { log } from '@wompland/telemetry';
import type { Context, MiddlewareHandler } from 'hono';
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import type { JWTPayload } from 'jose';
import { decodeJwt } from 'jose';
import { z } from 'zod';
import type { OidcConfig } from './config.ts';
import { noAccessPage, signedOutPage, signInExpiredPage, signInFailedPage } from './pages.ts';
import type { CodeRedemption, VerifiedTokens } from './provider.ts';
import { Provider } from './provider.ts';
import type { Session } from './rechecker.ts';
import { Rechecker, sessionFrom } from './rechecker.ts';
import { safeReturnTo } from './return-to.ts';
import { Sealer } from './sealed.ts';

const SESSION_LIFETIME_SECONDS = 7 * 24 * 60 * 60;
const SIGN_IN_LIFETIME_SECONDS = 10 * 60;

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
  fetch?: typeof fetch;
  now?: () => Date;
}

const sessionSchema: z.ZodType<Session, unknown> = z.object({
  idToken: z.string(),
  accessToken: z.string(),
  refreshToken: z.string().exactOptional(),
  checkedAt: z.number(),
  expiresAt: z.number(),
});

const attemptSchema = z.object({
  state: z.string(),
  nonce: z.string(),
  codeVerifier: z.string(),
  returnTo: z.string(),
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
  readonly #sealer: Sealer;
  readonly #sessionCookie: string;
  readonly #signInCookie: string;
  readonly #secure: boolean;
  readonly #now: () => Date;

  constructor(options: OidcClientOptions) {
    this.#config = options.config;
    this.#provider = new Provider(options.config, options.fetch ?? fetch);
    this.#now = options.now ?? (() => new Date());
    this.#rechecker = new Rechecker(this.#provider, () => this.#seconds());
    this.#sealer = new Sealer(options.config.sessionSecret, this.#now);
    this.#sessionCookie = `${options.cookiePrefix}_session`;
    this.#signInCookie = `${options.cookiePrefix}_sign_in`;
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
    const token = /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '')?.[1];
    return token === undefined ? undefined : this.#provider.subjectOf(token);
  }

  #createRoutes(): Hono<OidcEnv> {
    const routes = new Hono<OidcEnv>();
    routes.get('/auth/login', (c) => this.#startSignIn(c));
    routes.get('/auth/callback', (c) => this.#finishSignIn(c));
    routes.post('/auth/logout', csrf({ origin: this.#config.appUrl }), (c) => this.#signOut(c));
    routes.get('/auth/me', this.requireUser, (c) => c.json(c.var.user));
    routes.get('/auth/apps', (c) => this.#apps(c));
    routes.get('/auth/signed-out', (c) => c.html(signedOutPage()));
    return routes;
  }

  async #startSignIn(c: Context): Promise<Response> {
    const attempt: SignInAttempt = {
      state: randomToken(),
      nonce: randomToken(),
      codeVerifier: randomToken(),
      returnTo: safeReturnTo(c.req.query('return_to')),
    };
    const url = await this.#provider.authorizationUrl({
      state: attempt.state,
      nonce: attempt.nonce,
      code_challenge: await s256(attempt.codeVerifier),
    });
    setCookie(
      c,
      this.#signInCookie,
      await this.#sealer.seal({ ...attempt }, SIGN_IN_LIFETIME_SECONDS),
      {
        ...this.#cookieOptions('/auth'),
        maxAge: SIGN_IN_LIFETIME_SECONDS,
      },
    );
    return c.redirect(url);
  }

  async #finishSignIn(c: Context): Promise<Response> {
    const attempt = parseAttempt(await this.#sealer.unseal(getCookie(c, this.#signInCookie)));
    deleteCookie(c, this.#signInCookie, this.#cookieOptions('/auth'));
    const { state, code, error } = c.req.query();
    if (attempt === undefined || state !== attempt.state) return c.html(signInExpiredPage(), 400);
    if (error === 'access_denied') return c.html(noAccessPage(), 403);
    if (code === undefined) {
      const message = `The sign-in service answered ${error ?? 'without a code'}.`;
      return c.html(signInFailedPage(message), 400);
    }
    const { codeVerifier, nonce } = attempt;
    const tokens = await this.#redeem({ code, codeVerifier, nonce });
    if (tokens === undefined) {
      const message = 'The sign-in service could not confirm who you are. Please try again.';
      return c.html(signInFailedPage(message), 502);
    }
    await this.#startSession(c, tokens);
    return c.redirect(attempt.returnTo);
  }

  async #startSession(c: Context, tokens: VerifiedTokens): Promise<void> {
    const now = this.#seconds();
    const session = sessionFrom(tokens, now, now + SESSION_LIFETIME_SECONDS);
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
   * provider would sign them straight back in.
   */
  async #signOut(c: Context): Promise<Response> {
    const idToken = (await this.#storedSession(c))?.idToken;
    deleteCookie(c, this.#sessionCookie, this.#cookieOptions('/'));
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

  /** The session, while the provider still lets the person use the womp. */
  async #currentSession(c: Context): Promise<Session | undefined> {
    const stored = await this.#storedSession(c);
    return stored === undefined ? undefined : this.#rechecker.current(stored);
  }

  async #storedSession(c: Context): Promise<Session | undefined> {
    return parseSession(await this.#sealer.unseal(getCookie(c, this.#sessionCookie)));
  }

  #seconds(): number {
    return Math.floor(this.#now().getTime() / 1000);
  }

  #cookieOptions(path: string) {
    return { httpOnly: true, sameSite: 'Lax', secure: this.#secure, path } as const;
  }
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

function parseSession(payload: JWTPayload | undefined): Session | undefined {
  const result = sessionSchema.safeParse(payload);
  return result.success ? result.data : undefined;
}

function parseAttempt(payload: JWTPayload | undefined): SignInAttempt | undefined {
  const result = attemptSchema.safeParse(payload);
  return result.success ? result.data : undefined;
}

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
