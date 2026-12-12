import type { JWTPayload } from 'jose';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import { z } from 'zod';
import type { OidcConfig } from './config.ts';

const discoverySchema = z.object({
  issuer: z.string(),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  jwks_uri: z.url(),
  end_session_endpoint: z.url().optional(),
});
type Discovery = z.infer<typeof discoverySchema>;

const tokenResponseSchema = z.object({ id_token: z.string() });

export interface VerifiedIdToken {
  idToken: string;
  claims: JWTPayload;
}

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
    this.#fetch = fetchFn;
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

  /** Trades an authorization code for the person's ID token, verified. */
  async redeem(redemption: CodeRedemption): Promise<VerifiedIdToken> {
    const discovery = await this.#discover();
    const response = await this.#fetch(discovery.token_endpoint, {
      method: 'POST',
      headers: {
        authorization: this.#basicAuthorization(),
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: redemption.code,
        redirect_uri: this.redirectUri,
        code_verifier: redemption.codeVerifier,
      }),
    });
    if (!response.ok) {
      throw new Error(`The token endpoint answered ${response.status}: ${await response.text()}`);
    }
    const { id_token } = tokenResponseSchema.parse(await response.json());
    const { payload } = await jwtVerify(id_token, this.#jwks(discovery), {
      issuer: this.#config.issuer,
      audience: this.#config.clientId,
      algorithms: ['RS256'],
    });
    if (payload.nonce !== redemption.nonce) throw new Error('The ID token has the wrong nonce');
    return { idToken: id_token, claims: payload };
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
