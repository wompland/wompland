import type { JWTPayload } from 'jose';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import { z } from 'zod';
import type { OidcConfig } from './config.ts';

const discoverySchema = z.object({
  issuer: z.string(),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  jwks_uri: z.url(),
  userinfo_endpoint: z.url().optional(),
  end_session_endpoint: z.url().optional(),
  wompland_apps_endpoint: z.url().optional(),
});
type Discovery = z.infer<typeof discoverySchema>;

const tokenResponseSchema = z.object({
  id_token: z.string(),
  access_token: z.string(),
  refresh_token: z.string().optional(),
});

const userinfoSchema = z.object({ sub: z.string() });

const webUrl = z.url({ protocol: /^https?$/ });
const appsResponseSchema = z.object({
  apps: z.array(z.object({ name: z.string(), url: webUrl, logo: webUrl.optional() })),
});

/** An app for the menu of everything a person may use. */
export type MenuApp = z.infer<typeof appsResponseSchema>['apps'][number];

/** What the token endpoint gave us, with the ID token verified. */
export interface VerifiedTokens {
  idToken: string;
  claims: JWTPayload;
  accessToken: string;
  refreshToken?: string;
}

/** A womp waits for the provider on ordinary requests, so it must not wait long. */
const TIMEOUT_MS = 5_000;

export interface CodeRedemption {
  code: string;
  codeVerifier: string;
  nonce: string;
}

/** The OpenID Connect provider as this client uses it: discovery, the token endpoint and its keys. */
export class Provider {
  readonly #config: OidcConfig;
  readonly #fetch: typeof fetch;
  #discovery: Promise<Discovery> | undefined;
  #keys: ReturnType<typeof createRemoteJWKSet> | undefined;

  constructor(config: OidcConfig, fetchFn: typeof fetch) {
    this.#config = config;
    this.#fetch = (input, init) =>
      fetchFn(input, { signal: AbortSignal.timeout(TIMEOUT_MS), ...init });
  }

  get redirectUri(): string {
    return `${this.#config.appUrl}/auth/callback`;
  }

  async authorizationUrl(params: Record<string, string>): Promise<string> {
    const url = new URL((await this.#discover()).authorization_endpoint);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: this.#config.clientId,
      redirect_uri: this.redirectUri,
      scope: 'openid profile email',
      code_challenge_method: 'S256',
      ...params,
    }).toString();
    return url.toString();
  }

  /**
   * Where to send the person to sign out of the provider too, or undefined
   * when the provider has no end_session_endpoint. `idTokenHint` lets the
   * provider sign them out without asking first.
   */
  async endSessionUrl(idTokenHint: string | undefined): Promise<string | undefined> {
    const endpoint = (await this.#discover()).end_session_endpoint;
    if (endpoint === undefined) return undefined;
    const url = new URL(endpoint);
    url.searchParams.set('client_id', this.#config.clientId);
    url.searchParams.set('post_logout_redirect_uri', `${this.#config.appUrl}/auth/signed-out`);
    if (idTokenHint !== undefined) url.searchParams.set('id_token_hint', idTokenHint);
    return url.toString();
  }

  /** Trades an authorization code for the person's tokens. */
  async redeem(redemption: CodeRedemption): Promise<VerifiedTokens> {
    const response = await this.#requestTokens({
      grant_type: 'authorization_code',
      code: redemption.code,
      redirect_uri: this.redirectUri,
      code_verifier: redemption.codeVerifier,
    });
    if (!response.ok) {
      throw new Error(`The token endpoint answered ${response.status}: ${await response.text()}`);
    }
    const tokens = await this.#verifiedTokens(response);
    if (tokens.claims.nonce !== redemption.nonce) {
      throw new Error('The ID token has the wrong nonce');
    }
    return tokens;
  }

  /**
   * Asks whether a person may still use the womp. Returns fresh tokens, or
   * undefined when the provider says no. Throws when it gives no answer.
   */
  async refresh(refreshToken: string): Promise<VerifiedTokens | undefined> {
    const response = await this.#requestTokens({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    if (response.status === 400 || response.status === 401) return undefined;
    if (!response.ok) throw new Error(`The token endpoint answered ${response.status}`);
    return this.#verifiedTokens(response);
  }

  /** The apps the person may use, or none when the provider keeps no such list. */
  async apps(accessToken: string): Promise<MenuApp[]> {
    const endpoint = (await this.#discover()).wompland_apps_endpoint;
    if (endpoint === undefined) return [];
    const response = await this.#fetch(endpoint, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) throw new Error(`${endpoint} answered ${response.status}`);
    return appsResponseSchema.parse(await response.json()).apps;
  }

  /**
   * The account id an access token stands for, whichever app it was given to,
   * or undefined when the provider does not accept it.
   */
  async subjectOf(accessToken: string): Promise<string | undefined> {
    const endpoint = (await this.#discover()).userinfo_endpoint;
    if (endpoint === undefined) throw new Error('The provider has no userinfo_endpoint');
    const response = await this.#fetch(endpoint, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (response.status === 401) return undefined;
    if (!response.ok) throw new Error(`${endpoint} answered ${response.status}`);
    return userinfoSchema.parse(await response.json()).sub;
  }

  async #requestTokens(form: Record<string, string>): Promise<Response> {
    const { token_endpoint } = await this.#discover();
    return this.#fetch(token_endpoint, {
      method: 'POST',
      headers: {
        authorization: this.#basicAuthorization(),
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(form),
    });
  }

  async #verifiedTokens(response: Response): Promise<VerifiedTokens> {
    const body = tokenResponseSchema.parse(await response.json());
    const { payload } = await jwtVerify(body.id_token, this.#jwks(await this.#discover()), {
      issuer: this.#config.issuer,
      audience: this.#config.clientId,
      algorithms: ['RS256'],
    });
    const tokens: VerifiedTokens = {
      idToken: body.id_token,
      claims: payload,
      accessToken: body.access_token,
    };
    if (body.refresh_token !== undefined) tokens.refreshToken = body.refresh_token;
    return tokens;
  }

  /** client_secret_basic form-encodes the id and secret before joining them (RFC 6749, section 2.3.1). */
  #basicAuthorization(): string {
    const encode = (value: string) => new URLSearchParams({ v: value }).toString().slice(2);
    return `Basic ${btoa(`${encode(this.#config.clientId)}:${encode(this.#config.clientSecret)}`)}`;
  }

  #discover(): Promise<Discovery> {
    this.#discovery ??= this.#fetchDiscovery().catch((error: unknown) => {
      this.#discovery = undefined;
      throw error;
    });
    return this.#discovery;
  }

  async #fetchDiscovery(): Promise<Discovery> {
    const url = `${this.#config.issuer}/.well-known/openid-configuration`;
    const response = await this.#fetch(url);
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    const discovery = discoverySchema.parse(await response.json());
    if (discovery.issuer !== this.#config.issuer) {
      throw new Error(`${url} names the issuer ${discovery.issuer}, not ${this.#config.issuer}`);
    }
    return discovery;
  }

  #jwks(discovery: Discovery) {
    this.#keys ??= createRemoteJWKSet(new URL(discovery.jwks_uri), {
      [customFetch]: this.#fetch,
    });
    return this.#keys;
  }
}
