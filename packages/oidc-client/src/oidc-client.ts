import type { Context, MiddlewareHandler } from 'hono';
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import type { JWTPayload } from 'jose';
import { decodeJwt } from 'jose';
import type { OidcConfig } from './config.ts';
import { problemPage, signOutForm, signInAgainLink } from './pages.ts';
import type { CodeRedemption, VerifiedIdToken } from './provider.ts';
import { Provider } from './provider.ts';
import { safeReturnTo } from './return-to.ts';
import { Sealer } from './sealed.ts';

const SESSION_LIFETIME_SECONDS = 7 * 24 * 60 * 60;
const SIGN_IN_LIFETIME_SECONDS = 10 * 60;

/** Who is signed in, from the claims AuthWomp gives for the `openid profile email` scopes. */
export interface SignedInUser {
  /** The account id: the only claim to key on. */
  sub: string;
  name?: string;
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

interface SignInAttempt {
  state: string;
  nonce: string;
  codeVerifier: string;
  returnTo: string;
}

/**
 * Signs people in to a womp with the authorization code flow and PKCE, and
 * keeps who signed in in a sealed session cookie. Mount `routes` at the root,
 * then put `requireUser` in front of everything that needs a signed-in user.
 */
export class OidcClient {
  readonly routes: Hono<OidcEnv>;
  readonly #config: OidcConfig;
  readonly #provider: Provider;
  readonly #sealer: Sealer;
  readonly #sessionCookie: string;
  readonly #signInCookie: string;
  readonly #secure: boolean;

  constructor(options: OidcClientOptions) {
    this.#config = options.config;
    this.#provider = new Provider(options.config, options.fetch ?? fetch);
    this.#sealer = new Sealer(options.config.sessionSecret, options.now ?? (() => new Date()));
    this.#sessionCookie = `${options.cookiePrefix}_session`;
    this.#signInCookie = `${options.cookiePrefix}_sign_in`;
    this.#secure = options.config.appUrl.startsWith('https:');
    this.routes = this.#createRoutes();
  }

  /**
   * Lets a signed-in, allowed user through and sets `c.var.user`. Sends a
   * page request to sign in, and answers any other request 401.
   */
  readonly requireUser: MiddlewareHandler<OidcEnv> = async (c, next) => {
    const user = await this.#currentUser(c);
    if (user === undefined) {
      if (!wantsPage(c)) return c.json({ error: 'Sign in to continue' }, 401);
      const returnTo = new URL(c.req.url).pathname + new URL(c.req.url).search;
      return c.redirect(`/auth/login?return_to=${encodeURIComponent(returnTo)}`);
    }
    if (!this.#allows(user)) return forbidden(c, user);
    c.set('user', user);
    await next();
  };

  #createRoutes(): Hono<OidcEnv> {
    const routes = new Hono<OidcEnv>();
    routes.get('/auth/login', (c) => this.#startSignIn(c));
    routes.get('/auth/callback', (c) => this.#finishSignIn(c));
    routes.post('/auth/logout', csrf({ origin: this.#config.appUrl }), (c) => this.#signOut(c));
    routes.get('/auth/me', this.requireUser, (c) => c.json(c.var.user));
    routes.get('/auth/signed-out', (c) =>
      c.html(
        problemPage({
          title: 'Signed out',
          message: 'You have signed out.',
          action: signInAgainLink(),
        }),
      ),
    );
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
    if (attempt === undefined || state !== attempt.state) {
      return c.html(
        problemPage({
          title: 'Sign-in expired',
          message: 'This sign-in was started too long ago or in another browser.',
          action: signInAgainLink(),
        }),
        400,
      );
    }
    if (code === undefined) {
      return c.html(
        problemPage({
          title: 'Sign-in failed',
          message: `The sign-in service answered ${error ?? 'without a code'}.`,
          action: signInAgainLink(),
        }),
        400,
      );
    }
    const verified = await this.#redeem({
      code,
      codeVerifier: attempt.codeVerifier,
      nonce: attempt.nonce,
    });
    if (verified === undefined) {
      return c.html(
        problemPage({
          title: 'Sign-in failed',
          message: 'The sign-in service could not confirm who you are. Please try again.',
          action: signInAgainLink(),
        }),
        502,
      );
    }
    setCookie(
      c,
      this.#sessionCookie,
      await this.#sealer.seal({ idToken: verified.idToken }, SESSION_LIFETIME_SECONDS),
      {
        ...this.#cookieOptions('/'),
        maxAge: SESSION_LIFETIME_SECONDS,
      },
    );
    return c.redirect(attempt.returnTo);
  }

  /** The ID token for the code, or undefined when the provider or its ID token fails us. */
  async #redeem(redemption: CodeRedemption): Promise<VerifiedIdToken | undefined> {
    try {
      return await this.#provider.redeem(redemption);
    } catch (error) {
      console.error('Sign-in failed at the token endpoint', error);
      return undefined;
    }
  }

  /**
   * Ends the session here, then at the provider, which sends the person back
   * to /auth/signed-out. Ending only this session would not be enough: the
   * provider would sign them straight back in.
   */
  async #signOut(c: Context): Promise<Response> {
    const idToken = await this.#sessionIdToken(c);
    deleteCookie(c, this.#sessionCookie, this.#cookieOptions('/'));
    return c.redirect((await this.#endSessionUrl(idToken)) ?? '/auth/signed-out');
  }

  /** Undefined when the provider cannot sign people out, or cannot be reached to say how. */
  async #endSessionUrl(idToken: string | undefined): Promise<string | undefined> {
    try {
      return await this.#provider.endSessionUrl(idToken);
    } catch (error) {
      console.error('Could not reach the provider to sign out there', error);
      return undefined;
    }
  }

  async #currentUser(c: Context): Promise<SignedInUser | undefined> {
    const idToken = await this.#sessionIdToken(c);
    return idToken === undefined ? undefined : userFrom(decodeJwt(idToken));
  }

  /**
   * The session holds only the ID token, verified when the person signed in:
   * it names the user, and it is the hint the provider wants at sign-out.
   */
  async #sessionIdToken(c: Context): Promise<string | undefined> {
    const session = await this.#sealer.unseal(getCookie(c, this.#sessionCookie));
    return typeof session?.idToken === 'string' ? session.idToken : undefined;
  }

  #allows(user: SignedInUser): boolean {
    const allowed = this.#config.allowedUsers;
    return allowed === 'anyone' || allowed.has(user.sub);
  }

  #cookieOptions(path: string) {
    return { httpOnly: true, sameSite: 'Lax', secure: this.#secure, path } as const;
  }
}

function forbidden(c: Context, user: SignedInUser): Response | Promise<Response> {
  const message = `${user.name ?? 'This account'} (account id ${user.sub}) is not on this app's list of users.`;
  if (!wantsPage(c)) return c.json({ error: message }, 403);
  return c.html(problemPage({ title: 'Not allowed', message, action: signOutForm() }), 403);
}

/** Browsers ask for HTML when they load a page; fetch calls from scripts do not. */
function wantsPage(c: Context): boolean {
  return c.req.method === 'GET' && (c.req.header('accept') ?? '').includes('text/html');
}

function userFrom(claims: JWTPayload): SignedInUser {
  if (claims.sub === undefined) throw new Error('The claims have no sub');
  const user: SignedInUser = { sub: claims.sub };
  for (const key of ['name', 'email', 'picture'] as const) {
    const value = claims[key];
    if (typeof value === 'string') user[key] = value;
  }
  return user;
}

function parseAttempt(payload: JWTPayload | undefined): SignInAttempt | undefined {
  if (payload === undefined) return undefined;
  const { state, nonce, codeVerifier, returnTo } = payload;
  if (
    typeof state !== 'string' ||
    typeof nonce !== 'string' ||
    typeof codeVerifier !== 'string' ||
    typeof returnTo !== 'string'
  ) {
    return undefined;
  }
  return { state, nonce, codeVerifier, returnTo };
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
