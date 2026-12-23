import type { JSONWebKeySet, JWTPayload } from 'jose';
import { jwtVerify } from 'jose';
import { z } from 'zod';
import type { OidcConfig } from './config.ts';
import { withoutTrailingSlashes } from './config.ts';
import { Credentials, refusesClient } from './credentials.ts';
import type { TokenRequest } from './destination.ts';
import { PublishedKeys } from './published-keys.ts';

const discoverySchema = z.object({
  issuer: z.string(),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  jwks_uri: z.url(),
  token_endpoint_auth_methods_supported: z.array(z.string()).default([]),
  scopes_supported: z.array(z.string()).default([]),
  userinfo_endpoint: z.url().optional(),
  end_session_endpoint: z.url().optional(),
  wompland_apps_endpoint: z.url().optional(),
});
type Discovery = z.infer<typeof discoverySchema>;

const refreshResponseSchema = z.object({
  id_token: z.string().optional(),
  access_token: z.string(),
  refresh_token: z.string().optional(),
});

const tokenResponseSchema = refreshResponseSchema.extend({
  id_token: z.string(),
  scope: z.string().optional(),
});

const userinfoSchema = z.looseObject({ sub: z.string() });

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
  keys: z.array(z.looseObject({ kty: z.string(), kid: z.string().exactOptional() })).min(1),
});

const webUrl = z.url({ protocol: /^https?$/ });
const appsResponseSchema = z.object({
  apps: z.array(z.object({ name: z.string(), url: webUrl, logo: webUrl.optional() })),
});

/** An app for the menu of everything a person may use. */
export type MenuApp = z.infer<typeof appsResponseSchema>['apps'][number];

/** What the token endpoint gave us for a refresh token. */
export interface RefreshedTokens {
  /** Verified. The provider may leave it out, and the one of the sign-in then still counts. */
  idToken?: string;
  accessToken: string;
  /** The provider may leave it out when the one it was asked with goes on working. */
  refreshToken?: string;
}

/** What the token endpoint gave us for a sign-in, with the ID token verified. */
export interface VerifiedTokens extends RefreshedTokens {
  idToken: string;
  claims: JWTPayload;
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

/** The provider has no scopes of womps, so it gives no tokens for them. AuthWomp does. */
export class NoWompTokensError extends Error {
  constructor() {
    super('The provider gives no tokens for calling other womps');
    this.name = 'NoWompTokensError';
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

/** The scopes of a womp start with its name. */
function isWompScope(scope: string): boolean {
  return /^[a-z]+womp\./.test(scope);
}

/** The OpenID Connect scope for a refresh token that outlasts the sign-in. */
const OFFLINE_ACCESS = 'offline_access';

/** The OpenID Connect provider as this client uses it: discovery, the token endpoint and its keys. */
export class Provider {
  readonly #config: OidcConfig;
  readonly #fetch: typeof fetch;
  readonly #credentials: Credentials;
  #discovery: Promise<Discovery> | undefined;
  /** Undefined until the provider has answered. */
  #knowsWomps: boolean | undefined;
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

  /**
   * Whether womps can call each other with tokens from the provider, as with AuthWomp. True until
   * it has said otherwise, which it has before anyone can sign in.
   */
  get knowsWomps(): boolean {
    return this.#knowsWomps ?? true;
  }

  /**
   * The `scope` of a request for `scopes`. Scopes of womps that the provider does not list are left
   * out, because it may refuse them.
   */
  async scopeFor(scopes: string[]): Promise<string> {
    const canAsk = (scope: string, { scopes_supported }: Discovery) =>
      !isWompScope(scope) || scopes_supported.includes(scope);
    const discovery = await this.#discoverWith((known) =>
      scopes.every((scope) => canAsk(scope, known)),
    );
    return scopes.filter((scope) => canAsk(scope, discovery)).join(' ');
  }

  /**
   * What a sign-in has to ask for to get a refresh token, if anything. A provider that knows womps
   * gives one with every sign-in, and takes this for asking to connect the womp.
   */
  async lastingScopes(): Promise<string[]> {
    const { scopes_supported } = await this.#discover();
    return !this.knowsWomps && scopes_supported.includes(OFFLINE_ACCESS) ? [OFFLINE_ACCESS] : [];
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
    const body = tokenResponseSchema.parse(await response.json());
    const claims = await this.#claimsOf(body.id_token);
    if (claims.nonce !== redemption.nonce) throw new Error('The ID token has the wrong nonce');
    const tokens: VerifiedTokens = {
      idToken: body.id_token,
      claims,
      accessToken: body.access_token,
    };
    if (body.refresh_token !== undefined) tokens.refreshToken = body.refresh_token;
    if (body.scope !== undefined) tokens.scope = body.scope;
    return tokens;
  }

  /**
   * Asks whether a person may still use the womp. Returns fresh tokens, or
   * undefined when the provider says no. Throws when it gives no answer.
   */
  async refresh(refreshToken: string): Promise<RefreshedTokens | undefined> {
    const response = await this.#requestTokens({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    if (await refusesClient(response)) {
      throw new Error('The provider does not know this womp by its secret or key');
    }
    if (response.status === 400 || response.status === 401) return undefined;
    if (!response.ok) throw new Error(`The token endpoint answered ${response.status}`);
    const body = refreshResponseSchema.parse(await response.json());
    const tokens: RefreshedTokens = { accessToken: body.access_token };
    if (body.refresh_token !== undefined) tokens.refreshToken = body.refresh_token;
    if (body.id_token !== undefined) {
      await this.#claimsOf(body.id_token);
      tokens.idToken = body.id_token;
    }
    return tokens;
  }

  /** What the provider says about a person, or undefined when it has nothing to ask. */
  async userinfo(accessToken: string): Promise<JWTPayload | undefined> {
    const endpoint = (await this.#discover()).userinfo_endpoint;
    if (endpoint === undefined) return undefined;
    const response = await this.#fetch(endpoint, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) throw new Error(`${endpoint} answered ${response.status}`);
    return userinfoSchema.parse(await response.json());
  }

  /** A token for calling another womp, for the person who gave the grant or as this womp itself. */
  async destinationToken({ destination, scope, grant }: TokenRequest): Promise<DestinationToken> {
    await this.#discover();
    if (!this.knowsWomps) throw new NoWompTokensError();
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

  /** Whether `apps` has a use for an access token. */
  async listsApps(): Promise<boolean> {
    return (await this.#discover()).wompland_apps_endpoint !== undefined;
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

  async #takesKeys(): Promise<boolean> {
    return takesKeys(await this.#discoverWith(takesKeys));
  }

  /** What `satisfies` if possible. A provider that did not before may have been updated since. */
  async #discoverWith(satisfies: (discovery: Discovery) => boolean): Promise<Discovery> {
    const known = await this.#discover();
    if (satisfies(known)) return known;
    this.#discovery = undefined;
    return this.#discover();
  }

  async #claimsOf(idToken: string): Promise<JWTPayload> {
    const { payload } = await jwtVerify(idToken, this.keys.findForIdToken, {
      issuer: (await this.#discover()).issuer,
      audience: this.#config.clientId,
      algorithms: ['RS256'],
    });
    return payload;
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
    // OpenID Connect names one address with and without the slash, so either one is this provider.
    if (withoutTrailingSlashes(discovery.issuer) !== this.#config.issuer) {
      throw new Error(`${url} names the issuer ${discovery.issuer}, not ${this.#config.issuer}`);
    }
    this.#knowsWomps = discovery.scopes_supported.some(isWompScope);
    return discovery;
  }

  async #fetchKeys(): Promise<JSONWebKeySet> {
    const { jwks_uri } = await this.#discover();
    const response = await this.#fetch(jwks_uri, { signal: AbortSignal.timeout(KEYS_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`${jwks_uri} answered ${response.status}`);
    return jwksSchema.parse(await response.json());
  }
}
