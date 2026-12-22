import type { CryptoKey, JWK, JWTHeaderParameters } from 'jose';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { OidcConfig } from './config.ts';

export const ISSUER = 'https://auth.example';
export const OPML_WOMP = 'https://opml.example';
export const RIVER_WOMP = 'https://river.example';
/** RiverWomp's client id, and so the subject of its own tokens. */
export const RIVER_WOMP_ID = 'river-client';
export const ADA = '6f1c0b52-ada';

export function configOf(appUrl: string, clientId: string, issuer = ISSUER): OidcConfig {
  return {
    issuer,
    clientId,
    clientSecret: 'secret',
    appUrl,
    sessionSecret: 'a session secret of at least 32 chars',
  };
}

/** A clock that only moves when a test moves it. */
export class TestClock {
  #ms = Date.parse('2026-12-01T00:00:00Z');
  readonly now = (): Date => new Date(this.#ms);

  get seconds(): number {
    return this.#ms / 1000;
  }

  pass(seconds: number): void {
    this.#ms += seconds * 1000;
  }
}

/** AuthWomp as a womp that takes calls sees it: discovery and the keys it signs with. */
export class FakeKeyServer {
  readonly #clock: TestClock;
  readonly #published: JWK[] = [];
  #signing: { kid: string; privateKey: CryptoKey } | undefined;
  /** Whose sign-in access token `opaque` is. */
  readonly opaqueSubject = 'grace';
  isDown = false;
  requests = 0;
  keyRequests = 0;
  userinfoRequests = 0;

  constructor(clock: TestClock) {
    this.#clock = clock;
  }

  /** Signs with a new key from now on, and publishes it. */
  async addKey(kid: string): Promise<void> {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    this.#published.push({ ...(await exportJWK(publicKey)), kid, alg: 'RS256', use: 'sig' });
    this.#signing = { kid, privateKey };
  }

  readonly fetch: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    this.requests++;
    if (url === `${ISSUER}/jwks`) this.keyRequests++;
    if (this.isDown) return Promise.reject(new TypeError('fetch failed'));
    if (url === `${ISSUER}/jwks`) return Promise.resolve(Response.json({ keys: this.#published }));
    if (url === `${ISSUER}/userinfo`) {
      this.userinfoRequests++;
      const isGood = new Headers(init?.headers).get('authorization') === 'Bearer opaque';
      const answer = isGood
        ? Response.json({ sub: this.opaqueSubject })
        : new Response('no', { status: 401 });
      return Promise.resolve(answer);
    }
    return Promise.resolve(
      Response.json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/authorize`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/jwks`,
        userinfo_endpoint: `${ISSUER}/userinfo`,
      }),
    );
  };

  /** A good token for RiverWomp to read Ada's titles at OpmlWomp, but for `changes`. */
  token(
    changes: Record<string, unknown> = {},
    header: { typ?: string; kid?: string | undefined } = {},
  ): Promise<string> {
    if (this.#signing === undefined) throw new Error('Add a key first');
    const { kid, privateKey } = this.#signing;
    const now = this.#clock.seconds;
    const claims = {
      iss: ISSUER,
      aud: OPML_WOMP,
      sub: ADA,
      client_id: RIVER_WOMP_ID,
      scope: 'opmlwomp.titles.read',
      iat: now,
      exp: now + 300,
      jti: 'token-1',
      ...changes,
    };
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', typ: 'at+jwt', kid, ...header } as JWTHeaderParameters)
      .sign(privateKey);
  }
}
