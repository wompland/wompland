import { once } from 'node:events';
import type { Server } from 'node:http';
import { createServer } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT, decodeJwt } from 'jose';
import type { CryptoKey, JWK } from 'jose';
import Provider from 'oidc-provider';
import type { Browser, Page } from './browser.ts';

const CLIENT = { id: 'womp', secret: 'only for this test' };
/** Shorter than the time between two checks of a session, so that each check needs a new token. */
const TOKEN_SECONDS = 2;

/** A request to the server and its answer, once `oidc-provider` is done with it. */
interface Exchange {
  oidc?: { route: string; params?: Record<string, unknown> };
  status: number;
  body: unknown;
}

/** What a token endpoint answers, as far as this server changes it. */
interface TokenAnswer {
  id_token?: string;
}

/**
 * `oidc-provider`, a certified OpenID Connect server, set up to do what the standard allows and
 * AuthWomp does not. Its issuer ends in a slash. It has one key, and names it nowhere. It gives a
 * name only at `/userinfo`, and a refresh token only for `offline_access` that the person agreed
 * to. Each refresh token works once, and brings no new ID token.
 */
export class OtherServer {
  readonly #server: Server;
  /** How many refresh tokens were traded for new ones. */
  refreshes = 0;
  /** The scopes that the last sign-in asked for. */
  askedScopes: string[] = [];

  private constructor(server: Server) {
    this.#server = server;
  }

  /** Starts it at `address` for the womp at `wompAddress`. Every username works, without a password. */
  static async start(address: string, wompAddress: string): Promise<OtherServer> {
    const { privateKey } = await generateKeyPair('RS256', { extractable: true });
    const provider = new Provider(`${address}/`, {
      clients: [
        {
          client_id: CLIENT.id,
          client_secret: CLIENT.secret,
          grant_types: ['authorization_code', 'refresh_token'],
          redirect_uris: [`${wompAddress}/auth/callback`],
          post_logout_redirect_uris: [`${wompAddress}/auth/signed-out`],
        },
      ],
      jwks: { keys: [{ ...(await exportJWK(privateKey)), alg: 'RS256', use: 'sig' }] },
      cookies: { keys: ['only for this test'] },
      claims: { openid: ['sub'], profile: ['name', 'preferred_username'] },
      findAccount: (_, id) => ({
        accountId: id,
        claims: () => ({ sub: id, name: `${id} at home`, preferred_username: id }),
      }),
      rotateRefreshToken: true,
      ttl: { AccessToken: TOKEN_SECONDS, IdToken: TOKEN_SECONDS },
    });
    const server = createServer((request, response) => {
      void provider.callback()(request, response);
    });
    const other = new OtherServer(server);
    provider.use(async (ctx, next) => {
      await next();
      await other.#asOthersDo(ctx, privateKey);
    });
    server.listen(Number(new URL(address).port));
    await once(server, 'listening');
    return other;
  }

  /** The settings of a womp that signs people in here. */
  settings(address: string): Record<string, string> {
    return {
      OIDC_ISSUER: `${address}/`,
      OIDC_CLIENT_ID: CLIENT.id,
      OIDC_CLIENT_SECRET: CLIENT.secret,
    };
  }

  async stop(): Promise<void> {
    this.#server.closeAllConnections();
    this.#server.close();
    await once(this.#server, 'close');
  }

  async #asOthersDo(ctx: Exchange, key: CryptoKey): Promise<void> {
    const { route, params } = ctx.oidc ?? {};
    if (route === 'authorization') this.askedScopes = String(params?.scope).split(' ');
    if (route === 'jwks') {
      const { keys } = ctx.body as { keys: JWK[] };
      ctx.body = { keys: keys.map(({ kid: _, ...jwk }) => jwk) };
    }
    if (route !== 'token' || ctx.status !== 200) return;
    const { id_token: idToken, ...answer } = ctx.body as TokenAnswer;
    if (params?.grant_type === 'refresh_token') {
      this.refreshes++;
      ctx.body = answer;
    } else if (idToken !== undefined) {
      ctx.body = { ...answer, id_token: await withoutKeyId(idToken, key) };
    }
  }
}

function withoutKeyId(idToken: string, key: CryptoKey): Promise<string> {
  return new SignJWT(decodeJwt(idToken)).setProtectedHeader({ alg: 'RS256' }).sign(key);
}

/** Opens a page of a womp, and signs in as `username` and agrees where the server asks for it. */
export async function signInAt(browser: Browser, address: string, username: string): Promise<Page> {
  let page = await browser.open(address);
  for (;;) {
    const prompt = /name="prompt" value="(login|consent)"/.exec(page.body)?.[1];
    if (prompt === undefined) return page;
    const { origin } = page.url;
    const action = /action="([^"]*\/interaction\/[^"]*)"/.exec(page.body)?.[1] ?? page.url.href;
    page = await browser.submit(new URL(action, origin), {
      prompt,
      login: username,
      password: 'any',
    });
  }
}
