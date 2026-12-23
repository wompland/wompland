import type { JSONWebKeySet, JWTPayload } from 'jose';
import { jwtVerify } from 'jose';
import { z } from 'zod';
import type { OidcConfig } from './config.ts';
import { Credentials, refusesClient } from './credentials.ts';
import type { TokenRequest } from './destination.ts';
import { PublishedKeys } from './published-keys.ts';

const discoverySchema = z.object({
  issuer: z.string(),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  jwks_uri: z.url(),
  token_endpoint_auth_methods_supported: z.array(z.string()).default([]),
  end_session_endpoint: z.url().optional(),
  wompland_apps_endpoint: z.url().optional(),
});
type Discovery = z.infer<typeof discoverySchema>;

const tokenResponseSchema = z.object({
  id_token: z.string(),
  access_token: z.string(),
  refresh_token: z.string().optional(),
  scope: z.string().optional(),
});

const destinationTokenSchema = z.object({
  access_token: z.string(),
  expires_in: z.number().positive(),
});

const errorResponseSchema = z.object({
  error: z.string(),
  error_description: z.string().default('no reason given'),
});

/** The parts of a JSON Web Key Set this client reads. `jose` checks each key when it is used. */
const jwksSchema = z.object({
  keys: z.array(z.looseObject({ kty: z.string(), kid: z.string() })).min(1),
});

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
  /** What the provider granted. It may leave this out when that is all that was asked for. */
  scope?: string;
}

/** What the token endpoint gave us for calling another womp. */
export interface DestinationToken {
  token: string;
  lifetimeSeconds: number;
}

/**
 * The provider refuses a token for another womp. The code `invalid_grant` means
 * that the grant is over, so the person has to sign in or connect again.
 */
export class TokenRefusedError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'TokenRefusedError';
    this.code = code;
  }
}

/** A womp waits for the provider on ordinary requests, so it must not wait long. */
const TIMEOUT_MS = 5_000;
/** Shorter, because a womp that sent a token is waiting too, and old keys go on working. */
const KEYS_TIMEOUT_MS = 2_000;

export interface CodeRedemption {
  code: string;
  codeVerifier: string;
  nonce: string;
}

function takesKeys({ token_endpoint_auth_methods_supported: methods }: Discovery): boolean {
  return methods.includes('private_key_jwt');
}

/** The OpenID Connect provider as this client uses it: discovery, the token endpoint and its keys. */
export class Provider {
  readonly #config: OidcConfig;
  readonly #fetch: typeof fetch;
  readonly #credentials: Credentials;
  #discovery: Promise<Discovery> | undefined;
  /** What tokens from the provider are checked against. */
  readonly keys: PublishedKeys;

  constructor(config: OidcConfig, fetchFn: typeof fetch, seconds: () => number) {
    this.#config = config;
    // The provider never redirects these requests, and most carry a secret or a token.
    this.#fetch = (input, init) =>
      fetchFn(input, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error', ...init });
    this.#credentials = new Credentials(config, seconds);
    this.keys = new PublishedKeys(() => this.#fetchKeys(), seconds);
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
    if (await refusesClient(response)) {
      throw new Error('The provider does not know this womp by its secret or key');
    }
    if (response.status === 400 || response.status === 401) return undefined;
    if (!response.ok) throw new Error(`The token endpoint answered ${response.status}`);
    return this.#verifiedTokens(response);
  }

  /** A token for calling another womp, for the person who gave the grant or as this womp itself. */
  async destinationToken({ destination, scope, grant }: TokenRequest): Promise<DestinationToken> {
    const response = await this.#requestTokens({
      ...(grant === undefined
        ? { grant_type: 'client_credentials' }
        : { grant_type: 'refresh_token', refresh_token: grant.refreshToken }),
      resource: destination,
      scope,
    });
    if (response.status === 400 || response.status === 401) {
      const { error, error_description } = errorResponseSchema.parse(await response.json());
      throw new TokenRefusedError(
        error,
        `The provider refused a token for ${scope} at ${destination}: ${error} (${error_description})`,
      );
    }
    if (!response.ok) throw new Error(`The token endpoint answered ${response.status}`);
    const body = destinationTokenSchema.parse(await response.json());
    return { token: body.access_token, lifetimeSeconds: body.expires_in };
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

  async #requestTokens(form: Record<string, string>): Promise<Response> {
    const { token_endpoint } = await this.#discover();
    return this.#credentials.send(
      () => this.#takesKeys(),
      (proof) =>
        this.#fetch(token_endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', ...proof.headers },
          body: new URLSearchParams({ ...form, ...proof.form }),
        }),
    );
  }

  /** A provider that took no keys before may have been updated since, so that is asked again. */
  async #takesKeys(): Promise<boolean> {
    if (takesKeys(await this.#discover())) return true;
    this.#discovery = undefined;
    return takesKeys(await this.#discover());
  }

  async #verifiedTokens(response: Response): Promise<VerifiedTokens> {
    const body = tokenResponseSchema.parse(await response.json());
    const { payload } = await jwtVerify(body.id_token, this.keys.find, {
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
    if (body.scope !== undefined) tokens.scope = body.scope;
    return tokens;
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

  async #fetchKeys(): Promise<JSONWebKeySet> {
    const { jwks_uri } = await this.#discover();
    const response = await this.#fetch(jwks_uri, { signal: AbortSignal.timeout(KEYS_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`${jwks_uri} answered ${response.status}`);
    return jwksSchema.parse(await response.json());
  }
}
