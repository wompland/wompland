import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Hono } from 'hono';
import type { JWK, JWTPayload } from 'jose';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { NewConnection, OidcEnv } from './oidc-client.ts';
import { OidcClient } from './oidc-client.ts';
import { withOwnSecrets } from './own-secrets.ts';
import { NoWompTokensError } from './provider.ts';
import type { SignedInUser } from './session.ts';
import { configOf, TestClock } from './testing.ts';

const SERVER = 'https://login.example';
const APP_URL = 'https://app.example';
const LISTS = 'https://opml.example';
const DAY = 24 * 60 * 60;

/**
 * An OpenID Connect server that does what the standard allows and AuthWomp does not: its issuer
 * ends in a slash, and it has one key and names none in its tokens. It gives a refresh token only
 * for `offline_access`, replaces it on each use, and then gives no new ID token.
 */
class OtherServer {
  readonly keys = generateKeyPair('RS256');
  readonly #clock: TestClock;
  issuer = `${SERVER}/`;
  tokenIssuer = this.issuer;
  published: JWK[] = [];
  scopes = ['openid', 'profile', 'email', 'offline_access'];
  claims: JWTPayload = { sub: 'ada', name: 'Ada', preferred_username: 'ada' };
  userinfo: JWTPayload | undefined;
  accessToken = 'opaque';
  /** Whether it ignores `offline_access` without `prompt=consent`, as the standard asks. */
  wantsConsent = false;
  /** What a refresh gives an ID token for, if it does. */
  refreshedClaims: JWTPayload | undefined;
  replacesTokens = true;
  /** What each sign-in asked for. */
  readonly asked: URLSearchParams[] = [];
  /** How many it has given. Only the last one works. */
  #refreshTokens = 0;

  constructor(clock: TestClock) {
    this.#clock = clock;
  }

  async publishKey(): Promise<void> {
    const { publicKey } = await this.keys;
    this.published = [{ ...(await exportJWK(publicKey)), use: 'sig' }];
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    switch (url) {
      case `${SERVER}/.well-known/openid-configuration`:
        return Response.json({
          issuer: this.issuer,
          authorization_endpoint: `${SERVER}/authorize`,
          token_endpoint: `${SERVER}/token`,
          jwks_uri: `${SERVER}/jwks`,
          userinfo_endpoint: `${SERVER}/userinfo`,
          scopes_supported: this.scopes,
        });
      case `${SERVER}/jwks`:
        return Response.json({ keys: this.published });
      case `${SERVER}/userinfo`:
        return this.userinfo === undefined
          ? new Response('broken', { status: 500 })
          : Response.json(this.userinfo);
      case `${SERVER}/token`: {
        const form = init?.body as URLSearchParams;
        return form.get('grant_type') === 'refresh_token' ? this.#refresh(form) : this.#signIn();
      }
      default:
        throw new Error(`Nothing should be sent to ${url}`);
    }
  };

  async #signIn(): Promise<Response> {
    const asked = this.asked.at(-1)!;
    const lasts =
      asked.get('scope')!.includes('offline_access') &&
      (!this.wantsConsent || asked.get('prompt') === 'consent');
    return Response.json({
      access_token: this.accessToken,
      id_token: await this.idToken({ ...this.claims, nonce: asked.get('nonce') }),
      ...(lasts ? { refresh_token: this.#nextRefreshToken() } : {}),
    });
  }

  async #refresh(form: URLSearchParams): Promise<Response> {
    if (form.get('refresh_token') !== `refresh-${this.#refreshTokens}`) {
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    return Response.json({
      access_token: this.accessToken,
      ...(this.replacesTokens ? { refresh_token: this.#nextRefreshToken() } : {}),
      ...(this.refreshedClaims && { id_token: await this.idToken(this.refreshedClaims) }),
    });
  }

  #nextRefreshToken(): string {
    return `refresh-${++this.#refreshTokens}`;
  }

  async idToken(claims: JWTPayload): Promise<string> {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(this.tokenIssuer)
      .setAudience('app')
      .setIssuedAt(this.#clock.seconds)
      .setExpirationTime('1h')
      .sign((await this.keys).privateKey);
  }
}

let folder: string;
let clock: TestClock;
let server: OtherServer;
let client: OidcClient;
let womp: Hono<OidcEnv>;
let kept: NewConnection[];
/** The cookies of the person's browser. */
let jar: Map<string, string>;

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'any-provider-'));
  clock = new TestClock();
  server = new OtherServer(clock);
  await server.publishKey();
  kept = [];
  jar = new Map();
  startWomp();
});

afterEach(() => rmSync(folder, { recursive: true }));

const secretsFile = () => join(folder, 'sign-in.json');
const sessionsFile = () => `${secretsFile()}.sessions`;

/** Starts the womp, or starts it again with only what it kept on disk. */
function startWomp(): void {
  const { sessionSecret: _, ...settings } = configOf(APP_URL, 'app', SERVER);
  client = new OidcClient({
    config: withOwnSecrets(settings, secretsFile()),
    cookiePrefix: 'app',
    silentSignIn: true,
    wompScopes: ['opmlwomp.titles.read'],
    appScopes: ['opmlwomp.shared-lists.read'],
    connectionScopes: ['opmlwomp.lists.read'],
    keepConnection: (connection) => kept.push(connection),
    fetch: server.fetch,
    now: clock.now,
  });
  womp = new Hono<OidcEnv>();
  womp.route('/', client.routes);
  womp.get('/grant', async (c) => c.json({ grant: (await client.signInGrant(c)) ?? null }));
  womp.use('*', client.requireUser);
  womp.get('/', (c) => c.text('home'));
}

/** Opens a page, and follows redirects through the server, which knows the person. */
async function open(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = {
    cookie: [...jar].map((pair) => pair.join('=')).join('; '),
    accept: 'text/html',
  };
  const response = await womp.request(path, { ...init, headers: { ...headers, ...init.headers } });
  for (const set of response.headers.getSetCookie()) {
    const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(set) ?? [];
    if (value === '') jar.delete(name);
    else jar.set(name, value);
  }
  const location = response.headers.get('location');
  if (location === null) return response;
  const { origin, pathname, search, searchParams } = new URL(location, APP_URL);
  if (origin === APP_URL) return open(pathname + search);
  assert.equal(`${origin}${pathname}`, `${SERVER}/authorize`);
  server.asked.push(searchParams);
  return open(`/auth/callback?code=c&state=${searchParams.get('state')}`);
}

const isSignedIn = async () => {
  const response = await open('/auth/me', { headers: { accept: 'application/json' } });
  return response.status === 200;
};
const me = async () => (await (await open('/auth/me')).json()) as SignedInUser;

describe('a provider that is not AuthWomp', () => {
  it('signs someone in, with a slash after its name and a key without one', async () => {
    assert.equal(await (await open('/')).text(), 'home');
  });

  it('is refused under another name', async () => {
    server.issuer = 'https://evil.example/';
    assert.equal((await open('/')).status, 500);
  });

  it('is refused when an ID token names it without the slash', async () => {
    server.tokenIssuer = SERVER;
    assert.equal((await open('/')).status, 502);
  });

  it('has to name the key when it has more than one that fits', async () => {
    const { publicKey } = await generateKeyPair('RS256');
    server.published.push({ ...(await exportJWK(publicKey)), use: 'enc' });
    assert.equal((await open('/')).status, 200);
    server.published.push({ ...(await exportJWK(publicKey)), use: 'sig' });
    jar.clear();
    clock.pass(30);
    assert.equal((await open('/')).status, 502);
  });

  it('can replace its only key', async () => {
    await open('/');
    const next = await generateKeyPair('RS256');
    Object.assign(server, { keys: Promise.resolve(next) });
    await server.publishKey();
    jar.clear();
    clock.pass(30);
    assert.equal((await open('/')).status, 200);
  });
});

describe('a session at a provider that is not AuthWomp', () => {
  it('lasts for seven days without a new ID token', async () => {
    await open('/');
    for (let day = 0; day < 6; day++) {
      clock.pass(DAY);
      assert.ok(await isSignedIn(), `after ${day + 1} days`);
    }
    assert.equal(server.asked.length, 1);
    clock.pass(DAY);
    assert.ok(!(await isSignedIn()));
  });

  it('ends when a new ID token names someone else', async () => {
    await open('/');
    clock.pass(5);
    server.refreshedClaims = { sub: 'eve' };
    assert.ok(!(await isSignedIn()));
  });

  it('goes on after a restart when refresh tokens work once', async () => {
    await open('/');
    for (let i = 0; i < 3; i++) {
      clock.pass(60);
      assert.ok(await isSignedIn());
      startWomp();
    }
    clock.pass(60);
    assert.ok(await isSignedIn());
    assert.equal(server.asked.length, 1);
  });

  it('leaves nothing behind once the person signs out', async () => {
    await open('/');
    clock.pass(5);
    await isSignedIn();
    assert.match(readFileSync(sessionsFile(), 'utf8'), /refresh-2/);
    const before = new Map(jar);
    await open('/auth/logout', { method: 'POST', headers: { origin: APP_URL } });
    assert.doesNotMatch(readFileSync(sessionsFile(), 'utf8'), /refresh/);
    jar = before;
    assert.ok(!(await isSignedIn()));
  });

  it('is not kept on disk when refresh tokens stay the same, as those of AuthWomp do', async () => {
    server.replacesTokens = false;
    await open('/');
    clock.pass(5);
    assert.ok(await isSignedIn());
    startWomp();
    clock.pass(5);
    assert.ok(await isSignedIn());
    assert.ok(!existsSync(sessionsFile()));
  });

  it('keeps no access token in the cookie, which has no room for a long one', async () => {
    server.accessToken = 'x'.repeat(3000);
    await open('/');
    assert.ok(jar.get('app_session')!.length < 2000);
  });
});

describe('asking for a refresh token', () => {
  it('names offline_access, and no scope of a womp', async () => {
    await open('/');
    assert.equal(server.asked[0]?.get('scope'), 'openid profile email offline_access');
    assert.equal(server.asked[0]?.get('prompt'), null);
  });

  it('leaves offline_access out when the provider does not list it', async () => {
    server.scopes = ['openid'];
    await open('/');
    assert.equal(server.asked[0]?.get('scope'), 'openid profile email');
    assert.equal(server.asked.length, 1);
  });

  it('asks the person to agree when the provider gives none without that', async () => {
    server.wantsConsent = true;
    assert.equal(await (await open('/')).text(), 'home');
    assert.deepEqual(
      server.asked.map((asked) => asked.get('prompt')),
      [null, 'consent'],
    );
    clock.pass(DAY);
    assert.ok(await isSignedIn());
  });

  it('signs in someone who does not agree, for 15 minutes', async () => {
    server.wantsConsent = true;
    const login = await womp.request('/auth/login');
    server.asked.push(new URL(login.headers.get('location')!).searchParams);
    const callback = async (from: Response, answer: string) => {
      const { searchParams } = new URL(from.headers.get('location')!);
      const cookie = [...from.headers.getSetCookie()].map((set) => set.split(';')[0]).join('; ');
      const state = searchParams.get('state');
      return womp.request(`/auth/callback?${answer}&state=${state}`, { headers: { cookie } });
    };
    const signedIn = await callback(login, 'code=c');
    const refused = await callback(signedIn, 'error=access_denied');
    assert.equal(refused.headers.get('location'), '/');
    assert.match(signedIn.headers.getSetCookie().join(), /app_session=./);
    assert.doesNotMatch(refused.headers.getSetCookie().join(), /app_session=/);
  });

  it('never shows that to someone who did not ask to sign in', async () => {
    server.wantsConsent = true;
    const navigation = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
    await open('/', { headers: navigation });
    assert.deepEqual(
      server.asked.map((asked) => asked.get('prompt')),
      ['none'],
    );
  });
});

describe('other womps at a provider that does not know them', () => {
  it('get no calls', async () => {
    await open('/');
    const opmlWomp = client.destination(LISTS);
    const grant = { refreshToken: 'refresh-1' };
    await assert.rejects(
      opmlWomp.forPerson(grant, 'opmlwomp.titles.read')('/x'),
      NoWompTokensError,
    );
    await assert.rejects(opmlWomp.asApp('opmlwomp.shared-lists.read')('/x'), NoWompTokensError);
    assert.deepEqual(await (await open('/grant')).json(), { grant: null });
    assert.equal(client.connectsWomps, false);
  });

  it('cannot be connected', async () => {
    await open('/');
    const response = await womp.request('/auth/connect?return_to=%2Fsettings', {
      headers: { cookie: `app_session=${jar.get('app_session')}` },
    });
    assert.equal(response.headers.get('location'), '/settings?connect=not-allowed');
    assert.deepEqual(kept, []);
  });

  it('are asked for once the provider lists them, without a restart', async () => {
    await open('/');
    server.scopes = ['openid', 'offline_access', 'opmlwomp.titles.read'];
    jar.clear();
    await open('/');
    clock.pass(5);
    jar.clear();
    await open('/');
    assert.equal(server.asked.at(-1)?.get('scope'), 'openid profile email opmlwomp.titles.read');
    assert.equal(client.connectsWomps, true);
  });
});

describe('the name of a person', () => {
  it('comes from /userinfo when the ID token has none, also after a check and a restart', async () => {
    server.claims = { sub: 'ada' };
    server.userinfo = { sub: 'ada', name: 'Ada Lovelace', preferred_username: 'ada' };
    await open('/');
    const { confirmedAt } = await me();
    clock.pass(DAY);
    startWomp();
    assert.deepEqual(await me(), {
      sub: 'ada',
      name: 'Ada Lovelace',
      username: 'ada',
      confirmedAt,
    });
  });

  it('is not taken from an answer about someone else', async () => {
    server.claims = { sub: 'ada' };
    server.userinfo = { sub: 'eve', name: 'Eve' };
    await open('/');
    assert.equal((await me()).name, undefined);
  });

  it('is not needed to sign in', async () => {
    server.claims = { sub: 'ada' };
    await open('/');
    assert.equal((await me()).sub, 'ada');
  });

  it('gives a username in lowercase, and none that does not fit in an address', async () => {
    const usernameFor = async (preferred_username: string) => {
      server.claims = { sub: 'ada', name: 'Ada', preferred_username };
      jar.clear();
      await open('/');
      return (await me()).username;
    };
    assert.equal(await usernameFor('Ada.L'), 'ada.l');
    assert.equal(await usernameFor('ada@example.com'), undefined);
    assert.equal(await usernameFor('ada/lovelace'), undefined);
  });
});
