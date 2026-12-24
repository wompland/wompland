import type { AppScope, PersonScope, WompScope } from '@wompland/domain';
import type { Context, MiddlewareHandler } from 'hono';
import type { JWTVerifyGetKey } from 'jose';
import { errors, jwtVerify } from 'jose';
import { z } from 'zod';
import type { OidcConfig } from './config.ts';
import type { McpServer } from './mcp-server.ts';
import type { PublishedKeys } from './published-keys.ts';
import { KeysUnavailableError } from './published-keys.ts';

const CLOCK_TOLERANCE_SECONDS = 5;

/** Another womp that calls as itself. */
export interface AppCaller {
  /** The client id of the womp that calls. */
  clientId: string;
}

/** Another womp that calls for a person. */
export interface PersonCaller extends AppCaller {
  /** The account id of the person. */
  sub: string;
}

/** An agent, such as Claude, that a person connected to this womp. */
export interface AgentCaller extends PersonCaller {
  /** What the person agreed to. A tool that needs something else has to refuse. */
  scopes: PersonScope[];
}

/** The Hono environment of routes behind `requireAgentToken`, which sets `c.var.caller`. */
export interface AgentCallerEnv {
  Variables: { caller: AgentCaller };
}

/** The Hono environment of routes behind `requirePersonToken`, which sets `c.var.caller`. */
export interface PersonCallerEnv {
  Variables: { caller: PersonCaller };
}

/** The Hono environment of routes behind `requireAppToken`, which sets `c.var.caller`. */
export interface AppCallerEnv {
  Variables: { caller: AppCaller };
}

const claimsSchema = z.object({
  /** One destination. A list, which JWTs allow, is refused. */
  aud: z.string(),
  sub: z.string().min(1),
  client_id: z.string().min(1),
  scope: z.string(),
  jti: z.string().min(1),
  iat: z.number(),
  exp: z.number(),
});
type Claims = z.infer<typeof claimsSchema>;

/**
 * Checks the tokens that other womps send, as docs/authorization.md describes.
 * Each token is a JWT access token (RFC 9068) that AuthWomp made for this womp.
 */
export class ReceivedTokens {
  readonly #config: OidcConfig;
  readonly #keys: PublishedKeys;
  readonly #now: () => Date;

  constructor(config: OidcConfig, keys: PublishedKeys, now: () => Date) {
    this.#config = config;
    this.#keys = keys;
    this.#now = now;
  }

  requirePerson(scope: PersonScope): MiddlewareHandler<PersonCallerEnv> {
    return async (c, next) => {
      const claims = await this.#check(c, { scope, kind: 'person' });
      if (claims instanceof Response) return claims;
      c.set('caller', { sub: claims.sub, clientId: claims.client_id });
      return next();
    };
  }

  requireApp(scope: AppScope): MiddlewareHandler<AppCallerEnv> {
    return async (c, next) => {
      const claims = await this.#check(c, { scope, kind: 'app' });
      if (claims instanceof Response) return claims;
      c.set('caller', { clientId: claims.client_id });
      return next();
    };
  }

  /**
   * Lets an agent through that has any of the womp's `agentScopes`. The answer that refuses one
   * tells it where to sign in (RFC 9728, section 5.1).
   */
  requireAgent({ resource, metadataUrl, scopes }: McpServer): MiddlewareHandler<AgentCallerEnv> {
    const signIn = `resource_metadata="${metadataUrl}", scope="${scopes.join(' ')}"`;
    return async (c, next) => {
      const token = bearerToken(c);
      // An agent that sent nothing did nothing wrong, so it gets no error (RFC 6750, section 3.1).
      if (token === undefined) return refuse(c, 401, signIn);
      const claims = await this.#claimsOrUnavailable(c, token, resource);
      if (claims instanceof Response) return claims;
      if (claims === undefined) return refuse(c, 401, `error="invalid_token", ${signIn}`);
      const granted = claims.scope.split(' ');
      const allowed = scopes.filter((scope) => granted.includes(scope));
      if (allowed.length === 0 || claims.sub === claims.client_id) {
        return refuse(c, 403, `error="insufficient_scope", ${signIn}`);
      }
      c.set('caller', { sub: claims.sub, clientId: claims.client_id, scopes: allowed });
      return next();
    };
  }

  /** The claims of the request's token, or the answer that refuses it. */
  async #check(c: Context, needed: Needed): Promise<Claims | Response> {
    const token = bearerToken(c);
    const claims =
      token === undefined
        ? undefined
        : await this.#claimsOrUnavailable(c, token, this.#config.appUrl);
    if (claims instanceof Response) return claims;
    if (claims === undefined) return refuse(c, 401, 'error="invalid_token"');
    if (!allows(claims, needed)) {
      return refuse(c, 403, `error="insufficient_scope", scope="${needed.scope}"`);
    }
    return claims;
  }

  /** The claims of a good token, undefined for a bad one, or the answer when nobody can tell. */
  async #claimsOrUnavailable(
    c: Context,
    token: string,
    audience: string,
  ): Promise<Claims | Response | undefined> {
    try {
      return await this.#claimsOf(token, audience);
    } catch (error) {
      if (!(error instanceof KeysUnavailableError)) throw error;
      c.header('Cache-Control', 'no-store');
      return c.json({ error: 'Tokens cannot be checked right now' }, 503);
    }
  }

  /** Refuses other kinds of tokens, such as ID tokens, before it looks for their key. */
  readonly #keyOfAccessToken: JWTVerifyGetKey = (header, token) => {
    if (header.typ !== 'at+jwt') throw new errors.JWTInvalid('Not an access token');
    return this.#keys.find(header, token);
  };

  /** Undefined for a token that is not good at `audience`. */
  async #claimsOf(token: string, audience: string): Promise<Claims | undefined> {
    const now = this.#now();
    try {
      const { payload } = await jwtVerify(token, this.#keyOfAccessToken, {
        algorithms: ['RS256'],
        issuer: this.#config.issuer,
        audience,
        currentDate: now,
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
      });
      const { data } = claimsSchema.safeParse(payload);
      if (data === undefined) return undefined;
      const isFromTheFuture = data.iat > now.getTime() / 1000 + CLOCK_TOLERANCE_SECONDS;
      return isFromTheFuture ? undefined : data;
    } catch (error) {
      if (error instanceof errors.JOSEError) return undefined;
      throw error;
    }
  }
}

interface Needed {
  scope: WompScope;
  kind: 'person' | 'app';
}

function allows(claims: Claims, { scope, kind }: Needed): boolean {
  // In an app's own token, `sub` is the app (RFC 9068, section 2.2).
  const isAppsOwn = claims.sub === claims.client_id;
  return claims.scope.split(' ').includes(scope) && isAppsOwn === (kind === 'app');
}

/** The token in the Authorization header. One in a query string or a form does not count. */
function bearerToken(c: Context): string | undefined {
  return /^Bearer +(\S+)$/i.exec(c.req.header('authorization') ?? '')?.[1];
}

/** Refuses a token as RFC 6750 says. */
function refuse(c: Context, status: 401 | 403, challenge: string): Response {
  c.header('Cache-Control', 'no-store');
  c.header('WWW-Authenticate', `Bearer ${challenge}`);
  const error = status === 401 ? 'Send a WompLand access token' : 'The token does not allow this';
  return c.json({ error }, status);
}
