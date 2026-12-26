import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { OidcClient } from '@wompland/oidc-client';

import { closeConnections } from './close-connections.ts';
import { responseHeaders, RSS } from './include-server.ts';

const ISSUER = 'https://auth.example';

/** A list as OpmlWomp has it. */
export interface HostedList {
  owner: string;
  isPrivate: boolean;
  isShared: boolean;
  body: string;
}

interface Asked {
  path: string;
  headers: IncomingHttpHeaders;
}

/** A site that remembers what it was asked. */
export class Site {
  readonly asked: Asked[] = [];
  readonly pages = new Map<string, { status: number; body?: string; location?: string }>();
  readonly #server: Server;
  /** How long each answer takes. */
  delayMs = 0;
  origin = '';

  constructor() {
    this.#server = closeConnections(
      createServer((req, res) => {
        const path = req.url ?? '';
        this.asked.push({ path, headers: req.headers });
        const { status, body, headers } = this.answer(path, req.headers);
        const send = () => res.writeHead(status, { ...responseHeaders(), ...headers }).end(body);
        if (this.delayMs === 0) send();
        else setTimeout(send, this.delayMs);
      }),
    );
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
    this.origin = `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
    return this;
  }

  stop(): void {
    this.#server.close();
    this.#server.closeAllConnections();
  }

  /** How each request for a path came: with a token or without. */
  requestsFor(path: string): ('token' | 'plain')[] {
    return this.asked
      .filter((asked) => asked.path === path)
      .map(({ headers }) => (headers.authorization === undefined ? 'plain' : 'token'));
  }

  protected answer(
    path: string,
    _headers: IncomingHttpHeaders,
  ): { status: number; body?: string; headers?: Record<string, string> } {
    const page = this.pages.get(path);
    if (page === undefined) return path.endsWith('.xml') ? { status: 200, body: RSS } : MISSING;
    const { location, ...answer } = page;
    return location === undefined ? answer : { ...answer, headers: { location } };
  }
}

const MISSING = { status: 404, body: 'There is no list here.' };

/** OpmlWomp as `docs/authorization.md` describes it to a womp that reads lists. */
export class OpmlWompServer extends Site {
  readonly lists = new Map<string, HostedList>();
  /** Answers in place of everything, such as while it is down. */
  isDown = false;

  protected override answer(path: string, headers: IncomingHttpHeaders) {
    if (this.isDown) return { status: 503 };
    const list = this.lists.get(path);
    if (list === undefined) return super.answer(path, headers);
    const hasToken = headers.authorization !== undefined;
    if (list.isPrivate && !(hasToken && list.isShared)) return MISSING;
    const etag = `"${Buffer.from(list.body).toString('base64url').slice(-40)}"`;
    const about = { etag, ...(list.isPrivate && { 'Wompland-Owner': list.owner }) };
    return headers['if-none-match'] === etag
      ? { status: 304, headers: about }
      : { status: 200, body: list.body, headers: about };
  }
}

/** AuthWomp as RiverWomp asks it for a token of its own, or a server that knows no womps. */
export class TokenIssuer {
  state: 'approved' | 'not-approved' | 'down' | 'no-womps' = 'approved';
  asked = 0;

  readonly #fetch: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (!url.startsWith(ISSUER)) return fetch(input, init);
    if (this.state === 'down') return Promise.reject(new TypeError('fetch failed'));
    if (url !== `${ISSUER}/token`) {
      const endpoints = {
        authorization_endpoint: `${ISSUER}/authorize`,
        jwks_uri: `${ISSUER}/jwks`,
        scopes_supported: this.state === 'no-womps' ? ['openid'] : ['opmlwomp.shared-lists.read'],
      };
      return Promise.resolve(
        Response.json({ issuer: ISSUER, token_endpoint: `${ISSUER}/token`, ...endpoints }),
      );
    }
    this.asked++;
    if (this.state === 'not-approved') {
      const refusal = { error: 'invalid_scope', error_description: 'Not approved' };
      return Promise.resolve(Response.json(refusal, { status: 400 }));
    }
    const { resource } = Object.fromEntries(new URLSearchParams(init?.body as string));
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const token = `${part({ typ: 'at+jwt', alg: 'RS256' })}.${part({ aud: resource })}.x`;
    return Promise.resolve(
      Response.json({ access_token: token, token_type: 'Bearer', expires_in: 300, scope: '' }),
    );
  };

  /** What asks OpmlWomp at `origin` with RiverWomp's token. */
  caller(origin: string) {
    const client = new OidcClient({
      config: {
        issuer: ISSUER,
        clientId: 'riverwomp',
        clientSecret: 'secret',
        appUrl: 'https://river.example',
        sessionSecret: 'a session secret of at least 32 chars',
      },
      cookiePrefix: 'riverwomp',
      app: { name: 'RiverWomp' },
      appScopes: ['opmlwomp.shared-lists.read'],
      fetch: this.#fetch,
    });
    return client.destination(origin).asApp('opmlwomp.shared-lists.read');
  }
}
