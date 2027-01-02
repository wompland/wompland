import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { Hono } from 'hono';
import type { JWTPayload } from 'jose';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { OidcConfig } from './config.ts';
import type { NewConnection, OidcEnv } from './oidc-client.ts';
import { OidcClient } from './oidc-client.ts';
import { Sealer } from './sealed.ts';
import type { SignedInUser } from './session.ts';
import { WOMP_SCOPES } from './testing.ts';

const ISSUER = 'https://auth.example';
const APP_URL = 'https://app.example';
const ADA = {
  sub: 'user-ada',
  name: 'Ada',
  preferred_username: 'ada',
  email: 'ada@example.com',
};

const APPS = [
  { name: 'Account', url: `${ISSUER}/account`, logo: `${ISSUER}/mark.svg` },
  { name: 'App', url: `${APP_URL}/` },
];

const config: OidcConfig = {
  issuer: ISSUER,
  clientId: 'app',
  clientSecret: 'app-secret',
  appUrl: APP_URL,
  sessionSecret: 'a session secret of at least 32 chars',
};

/** AuthWomp as the client sees it: discovery, JWKS, and a token endpoint for one code. */
class FakeProvider {
  readonly keys = generateKeyPair('RS256');
  claims: JWTPayload = ADA;
  endSession = true;
  refreshToken: string | undefined = 'refresh-1';
  scope: string | undefined;
  /** How the provider answers a recheck. */
  recheck: 'allow' | 'refuse' | 'down' | 'unknown womp' = 'allow';
  rechecks = 0;
  /** When set, a recheck waits for it before it answers. */
  hold: Promise<void> | undefined;
  listsApps = true;
  lastIdToken = '';
  codeChallenge = '';
  nonce = '';

  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
      return Response.json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/authorize`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/jwks`,
        scopes_supported: ['openid', 'offline_access', ...WOMP_SCOPES],
        ...(this.listsApps ? { wompland_apps_endpoint: `${ISSUER}/apps` } : {}),
        ...(this.endSession ? { end_session_endpoint: `${ISSUER}/end-session` } : {}),
      });
    }
    if (url === `${ISSUER}/jwks`) {
      const jwk = await exportJWK((await this.keys).publicKey);
      return Response.json({ keys: [{ ...jwk, alg: 'RS256', kid: 'k1' }] });
    }
    if (url === `${ISSUER}/token`) return this.#token(new Headers(init?.headers), init?.body);
    if (url === `${ISSUER}/apps`) {
      const allowed = new Headers(init?.headers).get('authorization') === 'Bearer opaque';
      return allowed ? Response.json({ apps: APPS }) : new Response('no', { status: 401 });
    }
    return new Response('not found', { status: 404 });
  };

  async #token(headers: Headers, body: RequestInit['body']): Promise<Response> {
    const form = body instanceof URLSearchParams ? body : new URLSearchParams();
    if (form.get('grant_type') === 'refresh_token') return this.#refresh(headers, form);
    const verifierHash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(form.get('code_verifier') ?? ''),
    );
    const challenge = new Uint8Array(verifierHash).toBase64({
      alphabet: 'base64url',
      omitPadding: true,
    });
    if (
      headers.get('authorization') !== `Basic ${btoa('app:app-secret')}` ||
      form.get('code') !== 'the-code' ||
      form.get('redirect_uri') !== `${APP_URL}/auth/callback` ||
      challenge !== this.codeChallenge
    ) {
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    return this.#tokens({ ...this.claims, nonce: this.nonce });
  }

  async #refresh(headers: Headers, form: URLSearchParams): Promise<Response> {
    this.rechecks++;
    await this.hold;
    if (this.recheck === 'down') return new Response('restarting', { status: 502 });
    if (this.recheck === 'unknown womp') {
      return Response.json({ error: 'invalid_client' }, { status: 401 });
    }
    if (
      this.recheck === 'refuse' ||
      headers.get('authorization') !== `Basic ${btoa('app:app-secret')}` ||
      form.get('refresh_token') !== 'refresh-1'
    ) {
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    return this.#tokens(this.claims);
  }

  async #tokens(claims: JWTPayload): Promise<Response> {
    const idToken = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(ISSUER)
      .setAudience('app')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign((await this.keys).privateKey);
    this.lastIdToken = idToken;
    return Response.json({
      id_token: idToken,
      access_token: 'opaque',
      token_type: 'Bearer',
      ...(this.refreshToken === undefined ? {} : { refresh_token: this.refreshToken }),
      ...(this.scope === undefined ? {} : { scope: this.scope }),
    });
  }
}

let provider: FakeProvider;
let now: Date;
let app: Hono<OidcEnv>;
/** A page that anyone may open. */
let publicPage: Hono;

beforeEach(() => {
  provider = new FakeProvider();
  now = new Date('2026-12-01T00:00:00Z');
  const client = new OidcClient({
    config,
    cookiePrefix: 'app',
    fetch: provider.fetch,
    now: () => now,
  });
  app = new Hono<OidcEnv>();
  app.route('/', client.routes);
  app.use('*', client.requireUser);
  app.get('/api/secret', (c) => c.json({ for: c.var.user.sub }));
  app.get('/', (c) => c.text('home'));
  publicPage = new Hono().get('/signed-in', async (c) =>
    c.json({ signedIn: await client.signedIn(c) }),
  );
});

const PAGE = { accept: 'text/html' };

function cookiesFrom(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .filter((pair) => !pair?.endsWith('='))
    .join('; ');
}

/** Starts a sign-in and plays AuthWomp's part, as far as the redirect back to the callback. */
async function startSignIn(returnTo = '/') {
  const login = await app.request(`/auth/login?return_to=${encodeURIComponent(returnTo)}`);
  const authorize = new URL(login.headers.get('location') ?? '');
  provider.codeChallenge = authorize.searchParams.get('code_challenge') ?? '';
  provider.nonce = authorize.searchParams.get('nonce') ?? '';
  return {
    authorize,
    state: authorize.searchParams.get('state') ?? '',
    cookie: cookiesFrom(login),
  };
}

async function signIn(returnTo = '/') {
  const { state, cookie } = await startSignIn(returnTo);
  return app.request(`/auth/callback?code=the-code&state=${state}`, { headers: { cookie } });
}

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;
const RECHECK = 5;

/** Moves the clock on by `seconds`. */
function pass(seconds: number): void {
  now = new Date(now.getTime() + seconds * 1000);
}

describe('rechecking a sign-in', () => {
  let cookie: string;

  beforeEach(async () => {
    cookie = cookiesFrom(await signIn());
  });

  const secret = async () => app.request('/api/secret', { headers: { cookie } });

  it('shares an answer among requests within 5 seconds, such as those of one page', async () => {
    pass(RECHECK - 1);
    assert.equal((await secret()).status, 200);
    assert.equal(provider.rechecks, 0);
  });

  it('asks once, then trusts the answer for another 5 seconds, with fresh claims', async () => {
    pass(RECHECK);
    provider.claims = { ...ADA, name: 'Ada Lovelace', preferred_username: 'countess' };
    provider.refreshToken = undefined; // A provider may leave out a refresh token that has not changed.
    const me = await app.request('/auth/me', { headers: { cookie } });
    const user = (await me.json()) as SignedInUser;
    assert.equal(user.name, 'Ada Lovelace');
    assert.equal(user.username, 'countess');
    pass(RECHECK - 1);
    assert.equal((await secret()).status, 200);
    assert.equal(provider.rechecks, 1);
    pass(1);
    assert.equal((await secret()).status, 200);
    assert.equal(provider.rechecks, 2);
  });

  it('ends the session when the person may no longer use the app', async () => {
    pass(RECHECK);
    provider.recheck = 'refuse';
    const response = await secret();
    assert.equal(response.status, 401);
    provider.recheck = 'allow';
    assert.equal((await secret()).status, 401);
    assert.equal(provider.rechecks, 1);
  });

  it('never sets a cookie, so a late answer cannot undo a sign-out', async () => {
    pass(RECHECK);
    for (const answer of ['allow', 'down', 'refuse'] as const) {
      provider.recheck = answer;
      assert.deepEqual((await secret()).headers.getSetCookie(), []);
      pass(RECHECK);
    }
  });

  it('asks once for requests that arrive together', async () => {
    pass(RECHECK);
    let release = () => {};
    provider.hold = new Promise((resolve) => (release = resolve));
    const responses = [secret(), secret(), secret()];
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    assert.deepEqual(
      (await Promise.all(responses)).map(({ status }) => status),
      [200, 200, 200],
    );
    assert.equal(provider.rechecks, 1);
  });

  it('signs nobody out while an admin replaces the secret or key of the womp', async () => {
    provider.recheck = 'unknown womp';
    pass(RECHECK);
    assert.equal((await secret()).status, 200);
    provider.recheck = 'allow';
    pass(MINUTE);
    assert.equal((await secret()).status, 200);
    assert.equal(provider.rechecks, 2);
  });

  it('waits a minute before asking a provider that gave no answer again', async () => {
    provider.recheck = 'down';
    pass(RECHECK);
    await secret();
    pass(MINUTE - 1);
    assert.equal((await secret()).status, 200);
    assert.equal(provider.rechecks, 1);
    provider.recheck = 'refuse';
    pass(1);
    assert.equal((await secret()).status, 401);
  });

  it('keeps the session for an hour while the provider is down, and no longer', async () => {
    provider.recheck = 'down';
    pass(59 * MINUTE);
    assert.equal((await secret()).status, 200);
    pass(MINUTE);
    assert.equal((await secret()).status, 401);
  });

  it('ends the session when the provider answers for someone else', async () => {
    pass(RECHECK);
    provider.claims = { sub: 'user-eve' };
    assert.equal((await secret()).status, 401);
  });

  it('asks the person to sign in again after 15 minutes when the provider gave no refresh token', async () => {
    provider.refreshToken = undefined;
    cookie = cookiesFrom(await signIn());
    assert.equal((await secret()).status, 200);
    pass(15 * MINUTE - 1);
    assert.equal((await secret()).status, 200);
    pass(1);
    assert.equal((await secret()).status, 401);
  });
});

describe('GET /auth/apps', () => {
  it('lists the apps the person may use', async () => {
    const cookie = cookiesFrom(await signIn());
    const response = await app.request('/auth/apps', { headers: { cookie } });
    assert.deepEqual(await response.json(), { apps: APPS });
  });

  it('is empty when the provider keeps no list', async () => {
    provider.listsApps = false;
    const cookie = cookiesFrom(await signIn());
    const response = await app.request('/auth/apps', { headers: { cookie } });
    assert.deepEqual(await response.json(), { apps: [] });
  });

  it('needs a session', async () => {
    assert.equal((await app.request('/auth/apps')).status, 401);
  });
});

describe('telling whether a request is signed in', () => {
  const signedIn = async (headers: Record<string, string>) =>
    (await publicPage.request('/signed-in', { headers })).json();

  it('says yes to someone signed in', async () => {
    assert.deepEqual(await signedIn({ cookie: cookiesFrom(await signIn()) }), { signedIn: true });
  });

  it('says no to someone with no session, without sending them to sign in', async () => {
    const response = await publicPage.request('/signed-in', { headers: PAGE });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { signedIn: false });
  });

  it('says no once the person may no longer use the app', async () => {
    const cookie = cookiesFrom(await signIn());
    provider.recheck = 'refuse';
    pass(15 * MINUTE + 1);
    assert.deepEqual(await signedIn({ cookie }), { signedIn: false });
  });
});

describe('asking for scopes at other womps', () => {
  /** The womp after a deploy that needs a scope, on the same cookies. */
  let upgraded: Hono<OidcEnv>;

  beforeEach(() => {
    const client = new OidcClient({
      config,
      cookiePrefix: 'app',
      wompScopes: ['opmlwomp.titles.read', 'tubewomp.titles.read'],
      fetch: provider.fetch,
      now: () => now,
    });
    upgraded = new Hono<OidcEnv>();
    upgraded.route('/', client.routes);
    upgraded.get('/grant', async (c) => c.json({ grant: (await client.signInGrant(c)) ?? null }));
    upgraded.get('/', client.requireUser, (c) => c.text('home'));
  });

  const grant = async (cookie: string) =>
    (await upgraded.request('/grant', { headers: { cookie } })).json();

  it('names them in the sign-in request', async () => {
    const login = await upgraded.request('/auth/login');
    const authorize = new URL(login.headers.get('location') ?? '');
    assert.equal(
      authorize.searchParams.get('scope'),
      'openid profile email opmlwomp.titles.read tubewomp.titles.read',
    );
  });

  it('signs a person from before in again, once, though no scope is granted', async () => {
    const before = cookiesFrom(await signIn());
    const page = await upgraded.request('/', { headers: { ...PAGE, cookie: before } });
    assert.equal(page.headers.get('location'), '/auth/login?return_to=%2F');
    assert.deepEqual(await grant(before), { grant: null });
    app = upgraded;
    const after = cookiesFrom(await signIn());
    assert.equal((await upgraded.request('/', { headers: { cookie: after } })).status, 200);
    assert.deepEqual(await grant(after), { grant: { refreshToken: 'refresh-1' } });
  });

  it('keeps a session from a version that recorded no scopes, when the womp needs none', async () => {
    const sealer = new Sealer(config.sessionSecret, () => now);
    const [name, sealed] = cookiesFrom(await signIn()).split('=');
    const { wompScopes, ...older } = (await sealer.unseal(sealed)) ?? {};
    assert.equal(wompScopes, '');
    const cookie = `${name}=${await sealer.seal(older, DAY)}`;
    assert.equal((await app.request('/api/secret', { headers: { cookie } })).status, 200);
  });

  it('still tells the provider who signs out from a session from before', async () => {
    const cookie = cookiesFrom(await signIn());
    const response = await upgraded.request('/auth/logout', {
      method: 'POST',
      headers: { cookie, origin: APP_URL },
    });
    const location = new URL(response.headers.get('location') ?? '');
    assert.equal(location.searchParams.get('id_token_hint'), provider.lastIdToken);
  });
});

describe('connecting the womp', () => {
  const LISTS = 'opmlwomp.lists.read';
  let kept: NewConnection[];
  let cookie: string;
  let client: OidcClient;

  beforeEach(async () => {
    cookie = cookiesFrom(await signIn());
    kept = [];
    client = new OidcClient({
      config,
      cookiePrefix: 'app',
      connectionScopes: [LISTS, 'riverwomp.rivers.read'],
      keepConnection: (connection) => kept.push(connection),
      fetch: provider.fetch,
      now: () => now,
    });
    app = new Hono<OidcEnv>().route('/', client.routes);
    provider.refreshToken = 'connection-1';
    provider.scope = `openid offline_access ${LISTS} riverwomp.rivers.read`;
  });

  /** Asks to connect and comes back with `answer`. Gives the scope asked for and where that led. */
  async function connect(answer = 'code=the-code', session = cookie) {
    const start = await app.request('/auth/connect?return_to=%2Fsettings', { headers: { cookie } });
    const { searchParams } = new URL(start.headers.get('location') ?? '');
    provider.codeChallenge = searchParams.get('code_challenge') ?? '';
    provider.nonce = searchParams.get('nonce') ?? '';
    const response = await app.request(
      `/auth/callback?${answer}&state=${searchParams.get('state')}`,
      { headers: { cookie: `${session}; ${cookiesFrom(start)}` } },
    );
    return {
      asked: searchParams.get('scope'),
      askedFor: searchParams.get('login_hint'),
      response,
      to: response.headers.get('location'),
    };
  }

  it('keeps a connection of the person signed in, and leaves their sign-in as it is', async () => {
    const { asked, response, to } = await connect();
    assert.equal(asked, `openid offline_access ${LISTS} riverwomp.rivers.read`);
    assert.equal(to, '/settings');
    assert.deepEqual(kept, [
      { sub: ADA.sub, refreshToken: 'connection-1', scopes: [LISTS, 'riverwomp.rivers.read'] },
    ]);
    assert.doesNotMatch(response.headers.getSetCookie().join(), /app_session/);
  });

  it('says which of the scopes an admin has allowed', async () => {
    provider.scope = `openid offline_access ${LISTS}`;
    await connect();
    assert.deepEqual(kept[0]?.scopes, [LISTS]);
  });

  it('refuses the connection of anyone but the person signed in', async () => {
    provider.claims = { ...ADA, sub: 'user-eve' };
    assert.equal((await connect()).to, '/settings?connect=other-person');
    provider.claims = ADA;
    assert.equal((await connect('code=the-code', '')).to, '/settings?connect=other-person');
    assert.deepEqual(kept, []);
  });

  it('says whose connection it wants, so that the provider can refuse to make another', async () => {
    const { askedFor, to } = await connect('error=account_selection_required');
    assert.equal(askedFor, ADA.sub);
    assert.equal(to, '/settings?connect=other-person');
  });

  it('does not take a sign-in for a connection when the provider made none', async () => {
    for (const scope of ['openid profile email', undefined]) {
      provider.scope = scope;
      assert.equal((await connect()).to, '/settings?connect=not-allowed');
    }
    assert.deepEqual(kept, []);
  });

  it('goes back and says so when the person did not agree, or the provider failed', async () => {
    assert.equal((await connect('error=access_denied')).to, '/settings?connect=cancelled');
    assert.equal((await connect('error=server_error')).to, '/settings?connect=failed');
    assert.equal((await connect('code=stale')).to, '/settings?connect=failed');
    assert.deepEqual(kept, []);
  });

  it('asks someone who is not signed in to sign in first', async () => {
    const response = await app.request('/auth/connect?return_to=%2Fsettings', { headers: PAGE });
    assert.equal(
      response.headers.get('location'),
      '/auth/login?return_to=%2Fauth%2Fconnect%3Freturn_to%3D%252Fsettings',
    );
  });

  describe('without showing the person anything', () => {
    const NAVIGATION = { ...PAGE, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };

    beforeEach(() => {
      app.get(
        '/reader',
        client.requireUser,
        async (c) => (await client.connectSilently(c)) ?? c.text('The page'),
      );
    });

    const open = (path: string, jar = cookie, headers: Record<string, string> = NAVIGATION) =>
      app.request(path, { headers: { ...headers, cookie: jar } });

    /** Opens the page and has the provider answer. Gives where that led, and the cookies after it. */
    async function comeBack(answer: string) {
      const start = await open('/reader?feed=3');
      const { searchParams } = new URL(start.headers.get('location') ?? '');
      assert.equal(searchParams.get('prompt'), 'none');
      assert.equal(searchParams.get('login_hint'), ADA.sub);
      provider.codeChallenge = searchParams.get('code_challenge') ?? '';
      provider.nonce = searchParams.get('nonce') ?? '';
      const jar = `${cookie}; ${cookiesFrom(start)}`;
      const end = await app.request(`/auth/callback?${answer}&state=${searchParams.get('state')}`, {
        headers: { cookie: jar },
      });
      return { to: end.headers.get('location') ?? '', jar };
    }

    it('keeps the connection and goes back to the page', async () => {
      assert.equal((await comeBack('code=the-code')).to, '/reader?feed=3');
      assert.equal(kept.length, 1);
    });

    it('does not try again at once, whatever came of it', async () => {
      const { to, jar } = await comeBack('code=the-code');
      assert.equal(await (await open(to, jar)).text(), 'The page');
      const failed = await comeBack('error=server_error');
      assert.equal(failed.to, '/reader?feed=3&connect=failed');
      assert.equal(await (await open(failed.to)).text(), 'The page', 'also without the cookie');
    });

    it('tells apart that the provider wants to show a page', async () => {
      for (const error of ['consent_required', 'login_required']) {
        assert.equal((await comeBack(`error=${error}`)).to, '/reader?feed=3&connect=needs-person');
      }
      assert.equal(
        (await comeBack('error=access_denied')).to,
        '/reader?feed=3&connect=failed',
        'nobody cancelled',
      );
    });

    it('leaves requests of scripts alone, which cannot follow it', async () => {
      assert.equal(await (await open('/reader', cookie, PAGE)).text(), 'The page');
    });
  });

  it('does not ask for those scopes at a sign-in', async () => {
    assert.equal((await startSignIn()).authorize.searchParams.get('scope'), 'openid profile email');
  });
});

describe('OidcClient', () => {
  it('sends a page request with no session to sign in, keeping where it was going', async () => {
    const response = await app.request('/?view=all', { headers: PAGE });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/auth/login?return_to=%2F%3Fview%3Dall');
  });

  it('answers an API request with no session 401', async () => {
    assert.equal((await app.request('/api/secret')).status, 401);
  });

  it('asks the provider for a code with PKCE, state and nonce', async () => {
    const { authorize } = await startSignIn();
    assert.equal(authorize.origin + authorize.pathname, `${ISSUER}/authorize`);
    const params = Object.fromEntries(authorize.searchParams);
    assert.equal(params.client_id, 'app');
    assert.equal(params.redirect_uri, `${APP_URL}/auth/callback`);
    assert.equal(params.scope, 'openid profile email');
    assert.equal(params.code_challenge_method, 'S256');
    assert.ok(params.state && params.nonce && params.code_challenge);
  });

  it('signs the person in and goes back to where they were going', async () => {
    const callback = await signIn('/#/pipes/1');
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get('location'), '/#/pipes/1');
    const cookie = cookiesFrom(callback);
    const me = await app.request('/auth/me', { headers: { cookie } });
    const { confirmedAt, ...user } = (await me.json()) as SignedInUser;
    assert.deepEqual(user, {
      sub: 'user-ada',
      name: 'Ada',
      username: 'ada',
      email: 'ada@example.com',
    });
    assert.ok(Math.abs(confirmedAt - Date.now() / 1000) < 60);
    const secret = await app.request('/api/secret', { headers: { cookie } });
    assert.deepEqual(await secret.json(), { for: ADA.sub });
  });

  it('marks its cookies HttpOnly, SameSite=Lax and Secure', async () => {
    const callback = await signIn();
    const session = callback.headers.getSetCookie().find((c) => c.startsWith('app_session='));
    assert.match(session ?? '', /HttpOnly/);
    assert.match(session ?? '', /SameSite=Lax/);
    assert.match(session ?? '', /Secure/);
  });

  it('refuses a callback whose state this browser did not start', async () => {
    const { cookie } = await startSignIn();
    const response = await app.request('/auth/callback?code=the-code&state=forged', {
      headers: { cookie },
    });
    assert.equal(response.status, 400);
    assert.equal(cookiesFrom(response), '');
  });

  it('refuses a callback with no sign-in cookie', async () => {
    const { state } = await startSignIn();
    const response = await app.request(`/auth/callback?code=the-code&state=${state}`);
    assert.equal(response.status, 400);
  });

  it('says so when the provider does not let the account use the app', async () => {
    const { state, cookie } = await startSignIn();
    const response = await app.request(`/auth/callback?error=access_denied&state=${state}`, {
      headers: { cookie },
    });
    assert.equal(response.status, 403);
    const page = await response.text();
    assert.match(page, /does not have access to this app/);
    assert.match(page, /use another account/);
    assert.equal(cookiesFrom(response), '');
  });

  it('shows any other error the provider sent back', async () => {
    const { state, cookie } = await startSignIn();
    const response = await app.request(`/auth/callback?error=invalid_scope&state=${state}`, {
      headers: { cookie },
    });
    assert.equal(response.status, 400);
    assert.match(await response.text(), /invalid_scope/);
  });

  it('refuses an ID token minted for another sign-in', async () => {
    const { state, cookie } = await startSignIn();
    provider.nonce = 'another nonce';
    const response = await app.request(`/auth/callback?code=the-code&state=${state}`, {
      headers: { cookie },
    });
    assert.equal(response.status, 502);
    assert.match(await response.text(), /Sign in again/);
    assert.equal(cookiesFrom(response), '');
  });

  it('offers to try again when the provider refuses the code', async () => {
    const { state, cookie } = await startSignIn();
    const response = await app.request(`/auth/callback?code=stale-code&state=${state}`, {
      headers: { cookie },
    });
    assert.equal(response.status, 502);
    assert.match(await response.text(), /Sign in again/);
  });

  it('forgets a session after seven days, however often it was rechecked', async () => {
    const cookie = cookiesFrom(await signIn());
    pass(4 * DAY);
    assert.equal((await app.request('/api/secret', { headers: { cookie } })).status, 200);
    pass(3 * DAY + 1);
    assert.equal((await app.request('/api/secret', { headers: { cookie } })).status, 401);
    assert.equal(provider.rechecks, 1);
  });

  it('ignores a sign-in cookie passed off as a session', async () => {
    const login = await app.request('/auth/login');
    const signInCookie = cookiesFrom(login).replace(/^app_sign_in_[\w-]+=/, 'app_session=');
    assert.match(signInCookie, /^app_session=./);
    const response = await app.request('/api/secret', { headers: { cookie: signInCookie } });
    assert.equal(response.status, 401);
  });

  it('signs out locally when the provider cannot be reached', async () => {
    const cookie = cookiesFrom(await signIn());
    const offline = new OidcClient({
      config,
      cookiePrefix: 'app',
      fetch: () => Promise.reject(new TypeError('fetch failed')),
    });
    const response = await offline.routes.request('/auth/logout', {
      method: 'POST',
      headers: { cookie, origin: APP_URL, 'content-type': 'application/x-www-form-urlencoded' },
    });
    assert.equal(response.headers.get('location'), '/auth/signed-out');
    assert.match(response.headers.getSetCookie().join(), /app_session=;/);
  });

  it('ignores a session cookie it did not seal', async () => {
    const response = await app.request('/api/secret', {
      headers: { cookie: 'app_session=forged' },
    });
    assert.equal(response.status, 401);
  });

  function signOut(cookie = '') {
    return app.request('/auth/logout', {
      method: 'POST',
      headers: { cookie, origin: APP_URL, 'content-type': 'application/x-www-form-urlencoded' },
    });
  }

  it('signs out here and at the provider, hinting with the ID token', async () => {
    const cookie = cookiesFrom(await signIn());
    const response = await signOut(cookie);
    assert.equal(response.status, 302);
    assert.match(response.headers.getSetCookie().join(), /app_session=;/);
    const endSession = new URL(response.headers.get('location') ?? '');
    assert.equal(endSession.origin + endSession.pathname, `${ISSUER}/end-session`);
    assert.deepEqual(Object.fromEntries(endSession.searchParams), {
      client_id: 'app',
      post_logout_redirect_uri: `${APP_URL}/auth/signed-out`,
      id_token_hint: provider.lastIdToken,
    });
  });

  it('signs out at the provider without a hint when the session has already ended', async () => {
    const response = await signOut();
    const endSession = new URL(response.headers.get('location') ?? '');
    assert.equal(endSession.searchParams.get('id_token_hint'), null);
    assert.equal(endSession.searchParams.get('client_id'), 'app');
  });

  it('goes to the signed-out page when the provider has no end-session endpoint', async () => {
    provider.endSession = false;
    const response = await signOut(cookiesFrom(await signIn()));
    assert.equal(response.headers.get('location'), '/auth/signed-out');
  });

  it('shows the signed-out page to anyone', async () => {
    const response = await app.request('/auth/signed-out', { headers: PAGE });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Sign in again/);
  });

  it('refuses a sign-out posted from another site', async () => {
    const response = await app.request('/auth/logout', {
      method: 'POST',
      headers: {
        origin: 'https://evil.example',
        'content-type': 'application/x-www-form-urlencoded',
      },
    });
    assert.equal(response.status, 403);
  });
});

describe('silent sign-in', () => {
  /** What a browser sends when the person opens a page. */
  const NAVIGATION = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
  let silent: Hono<OidcEnv>;
  /** The cookies this browser holds, by name, and when it forgets them. */
  let jar: Map<string, { value: string; until: number }>;

  beforeEach(() => {
    const client = new OidcClient({
      config,
      cookiePrefix: 'app',
      silentSignIn: true,
      fetch: provider.fetch,
      now: () => now,
    });
    silent = new Hono<OidcEnv>()
      .get('/published/:name', (c) => c.text('public'))
      .get('/shared/:name', client.silentSignIn, async (c, next) => {
        if (c.req.param('name') === 'nobody') return next();
        return c.text((await client.signedIn(c)) ? 'shared, signed in' : 'shared');
      })
      .route('/', client.routes)
      .get('/', async (c) => c.text((await client.signedIn(c)) ? 'home' : 'landing'))
      .use('*', client.requireUser)
      .get('/api/secret', (c) => c.json({ for: c.var.user.sub }));
    jar = new Map();
  });

  /** A request from this browser, which keeps the cookies it is given. */
  async function browse(path: string, init: RequestInit = {}): Promise<Response> {
    const cookie = [...jar]
      .filter(([, { until }]) => until > now.getTime())
      .map(([name, { value }]) => `${name}=${value}`)
      .join('; ');
    const headers = { ...NAVIGATION, ...(cookie && { cookie }), ...init.headers };
    const response = await silent.request(path, { ...init, headers });
    for (const set of response.headers.getSetCookie()) {
      const [name = '', value = ''] = (set.split(';')[0] ?? '').split('=');
      if (value === '') jar.delete(name);
      else {
        const maxAge = Number(/Max-Age=(\d+)/.exec(set)?.[1] ?? Infinity);
        jar.set(name, { value, until: now.getTime() + maxAge * 1000 });
      }
    }
    return response;
  }

  /** Plays AuthWomp's part for the authorize URL a response sent the browser to. */
  function answerAs(response: Response, answer: { code: string } | { error: string }) {
    const authorize = new URL(response.headers.get('location') ?? '');
    provider.codeChallenge = authorize.searchParams.get('code_challenge') ?? '';
    provider.nonce = authorize.searchParams.get('nonce') ?? '';
    const state = authorize.searchParams.get('state') ?? '';
    return browse(`/auth/callback?${new URLSearchParams({ ...answer, state }).toString()}`);
  }

  it('sends a page load with no session to the provider, asking it not to show anything', async () => {
    const response = await browse('/?view=all');
    assert.equal(response.status, 302);
    const authorize = new URL(response.headers.get('location') ?? '');
    assert.equal(authorize.origin + authorize.pathname, `${ISSUER}/authorize`);
    const params = Object.fromEntries(authorize.searchParams);
    assert.equal(params.prompt, 'none');
    assert.equal(params.code_challenge_method, 'S256');
    assert.ok(params.state && params.nonce && params.code_challenge);
  });

  it('signs in someone the provider knows and goes back to the page', async () => {
    const callback = await answerAs(await browse('/?view=all'), { code: 'the-code' });
    assert.equal(callback.headers.get('location'), '/?view=all');
    assert.equal(await (await browse('/')).text(), 'home');
  });

  for (const error of ['login_required', 'interaction_required', 'access_denied', 'server_error']) {
    it(`goes back to the page signed out, with no error page, on ${error}`, async () => {
      const callback = await answerAs(await browse('/?view=all'), { error });
      assert.equal(callback.status, 302);
      assert.equal(callback.headers.get('location'), '/?view=all');
      const page = await browse('/?view=all');
      assert.equal(page.status, 200);
      assert.equal(await page.text(), 'landing');
    });
  }

  it('goes back to the page signed out when the provider refuses the code', async () => {
    const callback = await answerAs(await browse('/'), { code: 'stale-code' });
    assert.equal(callback.headers.get('location'), '/');
    assert.equal(await (await browse('/')).text(), 'landing');
  });

  it('asks again at the next page load, so that signing in at the provider carries over', async () => {
    await answerAs(await browse('/'), { error: 'login_required' });
    assert.equal(await (await browse('/')).text(), 'landing');
    await answerAs(await browse('/'), { code: 'the-code' });
    assert.equal(await (await browse('/')).text(), 'home');
  });

  it('asks again when a second click comes before the answer', async () => {
    await browse('/');
    await answerAs(await browse('/'), { code: 'the-code' });
    assert.equal(await (await browse('/')).text(), 'home');
  });

  it('shows the page after three attempts without an answer, and asks again a minute later', async () => {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      assert.equal((await browse('/')).status, 302);
    }
    assert.equal(await (await browse('/')).text(), 'landing');
    pass(MINUTE);
    assert.equal((await browse('/')).status, 302);
  });

  it('asks once for a page load that passes two routes that want to know', async () => {
    await answerAs(await browse('/shared/nobody'), { error: 'login_required' });
    assert.equal((await browse('/shared/nobody')).status, 401);
  });

  it('never loops when the way to the provider and back is slow', async () => {
    const response = await browse('/');
    pass(5 * MINUTE);
    await answerAs(response, { error: 'login_required' });
    assert.equal((await browse('/')).status, 200);
  });

  it('never loops for a browser that keeps no cookies', async () => {
    const response = await browse('/');
    jar.clear();
    const callback = await answerAs(response, { error: 'login_required' });
    assert.equal(callback.status, 400);
  });

  it('finishes sign-ins started in two tabs at once', async () => {
    const first = await browse('/one');
    const second = await browse('/two');
    assert.equal(
      (await answerAs(second, { error: 'login_required' })).headers.get('location'),
      '/two',
    );
    assert.equal((await answerAs(first, { code: 'the-code' })).headers.get('location'), '/one');
  });

  it('leaves crawlers, link unfurlers and scripts on the page itself', async () => {
    for (const headers of [{}, { accept: 'text/html' }, { 'sec-fetch-dest': 'iframe' }]) {
      const response = await silent.request('/', { headers });
      assert.equal(response.status, 200);
      assert.equal(await response.text(), 'landing');
    }
  });

  it('refuses to preload a page signed out, so that the browser loads it when it is opened', async () => {
    const response = await browse('/', { headers: { 'sec-purpose': 'prefetch;prerender' } });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await browse('/')).status, 302);
  });

  it('preloads a page for someone signed in', async () => {
    await answerAs(await browse('/'), { code: 'the-code' });
    const response = await browse('/', { headers: { 'sec-purpose': 'prefetch;prerender' } });
    assert.equal(await response.text(), 'home');
  });

  it('leaves anything but GET alone', async () => {
    assert.equal((await browse('/', { method: 'POST' })).status, 401);
  });

  it('answers API and asset requests as before', async () => {
    const api = { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' };
    assert.equal((await browse('/api/secret', { headers: api })).status, 401);
    const script = { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' };
    assert.equal((await browse('/app.js', { headers: script })).status, 401);
  });

  it('never touches routes registered before it', async () => {
    const response = await browse('/published/ada');
    assert.equal(response.status, 200);
    assert.deepEqual(response.headers.getSetCookie(), []);
  });

  describe('on a route registered before it that asks for it', () => {
    it('signs in someone the provider knows and goes back to the page', async () => {
      const response = await browse('/shared/ada');
      assert.equal(
        new URL(response.headers.get('location') ?? '').searchParams.get('prompt'),
        'none',
      );
      const callback = await answerAs(response, { code: 'the-code' });
      assert.equal(callback.headers.get('location'), '/shared/ada');
      assert.equal(await (await browse('/shared/ada')).text(), 'shared, signed in');
    });

    it('shows the page to someone the provider does not know, without asking twice', async () => {
      await answerAs(await browse('/shared/ada'), { error: 'login_required' });
      const response = await browse('/shared/ada');
      assert.equal(response.status, 200);
      assert.equal(await response.text(), 'shared');
    });

    it('leaves a page embedded in a frame on another site alone', async () => {
      const frame = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' };
      const response = await browse('/shared/ada', { headers: frame });
      assert.equal(response.status, 200);
      assert.deepEqual(response.headers.getSetCookie(), []);
    });

    it('lets every request through when the womp does not sign in silently', async () => {
      const client = new OidcClient({ config, cookiePrefix: 'app', fetch: provider.fetch });
      const shared = new Hono().get('/shared', client.silentSignIn, (c) => c.text('shared'));
      const response = await shared.request('/shared', { headers: NAVIGATION });
      assert.equal(response.status, 200);
    });
  });

  it('leaves its own routes alone', async () => {
    const response = await browse('/auth/signed-out');
    assert.equal(response.status, 200);
  });

  it('lets someone signed in through', async () => {
    await answerAs(await browse('/'), { code: 'the-code' });
    const response = await browse('/');
    assert.equal(await response.text(), 'home');
    assert.deepEqual(response.headers.getSetCookie(), []);
  });

  describe('after signing out', () => {
    const signOut = () =>
      browse('/auth/logout', {
        method: 'POST',
        headers: { origin: APP_URL, 'content-type': 'application/x-www-form-urlencoded' },
      });

    it('stays signed out until the browser closes when the provider cannot sign people out', async () => {
      provider.endSession = false;
      await answerAs(await browse('/'), { code: 'the-code' });
      await signOut();
      pass(DAY);
      assert.equal(await (await browse('/')).text(), 'landing');
    });

    it('signs the person in again once they signed in at the provider', async () => {
      await answerAs(await browse('/'), { code: 'the-code' });
      await signOut();
      await answerAs(await browse('/'), { code: 'the-code' });
      assert.equal(await (await browse('/')).text(), 'home');
    });

    it('shows the page signed out while the provider does not know them', async () => {
      await answerAs(await browse('/'), { code: 'the-code' });
      await signOut();
      await answerAs(await browse('/'), { error: 'login_required' });
      assert.equal(await (await browse('/')).text(), 'landing');
    });

    it('signs in again when the person asks, and then silently again after the session ends', async () => {
      await answerAs(await browse('/'), { code: 'the-code' });
      await signOut();
      const login = await browse('/auth/login?return_to=%2F');
      const callback = await answerAs(login, { code: 'the-code' });
      assert.equal(callback.headers.get('location'), '/');
      assert.equal(await (await browse('/')).text(), 'home');
      jar.delete('app_session');
      assert.equal((await browse('/')).status, 302);
    });
  });
});
