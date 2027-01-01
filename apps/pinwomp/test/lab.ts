import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { PersonScope } from '@wompland/domain';
import type { OidcEnv } from '@wompland/oidc-client';
import { Hono } from 'hono';

import { loadConfig } from '../src/config.ts';
import { Store } from '../src/db/store.ts';
import { createApp, type SignIn } from '../src/http/app.ts';
import { UnreadablePageError, type ReadPageDetails } from '../src/page-details.ts';

export const APP_URL = 'https://pin.example';

/** Sign-in is tested in @wompland/oidc-client. Here the `x-person` header says who is asking. */
const headerSignIn: SignIn = {
  routes: new Hono<OidcEnv>().get('/auth/login', (c) => c.text('Sign in')),
  requireUser: async (c, next) => {
    const sub = c.req.header('x-person');
    if (!sub) return c.redirect('/auth/login');
    c.set('user', { sub, confirmedAt: 0 });
    await next();
  },
  requireAgentToken: () => async (c, next) => {
    const sub = c.req.header('x-person');
    if (!sub) return c.text('Sign in', 401);
    const scopes = (c.req.header('x-scopes') ?? '').split(' ') as PersonScope[];
    c.set('caller', { sub, clientId: 'https://claude.example/client.json', scopes });
    await next();
  },
  signedIn: (c) => Promise.resolve(Boolean(c.req.header('x-person'))),
  connectsWomps: true,
};

/** PinWomp with a database of its own. */
export class Lab {
  /** Answers for the rest of the web. */
  readPage: ReadPageDetails = () => Promise.reject(new UnreadablePageError('Offline.'));
  readonly #folder = mkdtempSync(join(tmpdir(), 'pinwomp-'));
  readonly #store = new Store(join(this.#folder, 'pinwomp.db'));
  readonly #app = createApp({
    store: this.#store,
    config: loadConfig({ PINWOMP_OPEN: '1', APP_URL }),
    readPageDetails: (url) => this.readPage(url),
    signIn: headerSignIn,
  });

  stop(): void {
    this.#store.close();
    rmSync(this.#folder, { recursive: true });
  }

  async visit(path: string, init?: RequestInit): Promise<Response> {
    return this.#app.request(new URL(path, APP_URL).href, init);
  }

  person(name: string): Person {
    return new Person(this, name);
  }

  async agent(person: string, scopes: PersonScope[]): Promise<Agent> {
    const client = new Client({ name: 'test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL('/mcp', APP_URL), {
      requestInit: { headers: { 'x-person': person, 'x-scopes': scopes.join(' ') } },
      fetch: (address, init) => this.visit(String(address), init),
    });
    await client.connect(transport);
    return new Agent(client);
  }
}

export interface ShownPin {
  id: string;
  title: string;
}

/** Someone with a browser, which follows redirects. */
export class Person {
  readonly #lab: Lab;
  readonly #name: string;

  constructor(lab: Lab, name: string) {
    this.#lab = lab;
    this.#name = name;
  }

  open(path: string): Promise<Response> {
    return this.#lab.visit(path, { headers: { 'x-person': this.#name } });
  }

  async read(path: string): Promise<string> {
    return (await this.open(path)).text();
  }

  submit(
    path: string,
    fields: Record<string, string> | FormData = {},
    origin = APP_URL,
  ): Promise<Response> {
    return this.#lab.visit(path, {
      method: 'POST',
      headers: { 'x-person': this.#name, origin },
      body: fields instanceof FormData ? fields : new URLSearchParams(fields),
    });
  }

  /** Saves a pin whose title is the last part of its address, unless `fields` says otherwise. */
  async save(slug: string, fields: Record<string, string> = {}): Promise<void> {
    const pin = { url: `https://example.com/${slug}`, title: slug, ...fields };
    const response = await this.submit('/pins', pin);
    if (response.status !== 303) throw new Error(await response.text());
  }

  /** The pins that a list shows, in order. */
  async pins(path = '/pins'): Promise<ShownPin[]> {
    const page = await this.read(path);
    return [...page.matchAll(/\/([0-9a-f-]{36})\/edit[^"]*"\s+aria-label="Edit ([^"]*)"/g)].map(
      ([, id = '', title = '']) => ({ id, title }),
    );
  }

  async titles(path?: string): Promise<string[]> {
    return (await this.pins(path)).map(({ title }) => title);
  }

  async idOf(wanted: string, path?: string): Promise<string> {
    const pin = (await this.pins(path)).find(({ title }) => title === wanted);
    if (pin === undefined) throw new Error(`There is no pin ${wanted}`);
    return pin.id;
  }

  import(content: unknown): Promise<Response> {
    const form = new FormData();
    const text = typeof content === 'string' ? content : JSON.stringify(content);
    form.set('file', new File([text], 'pinboard.json', { type: 'application/json' }));
    return this.submit('/tools/import', form);
  }
}

/** Uses the tools of PinWomp, and gives what they say. */
export class Agent {
  readonly #client: Client;

  constructor(client: Client) {
    this.#client = client;
  }

  async tools(): Promise<string[]> {
    return (await this.#client.listTools()).tools.map(({ name }) => name);
  }

  async use(tool: string, input: Record<string, unknown> = {}): Promise<string> {
    const { content } = await this.#client.callTool({ name: tool, arguments: input });
    return content.map((part) => (part.type === 'text' ? part.text : part.type)).join('\n');
  }

  async ask<Answer>(tool: string, input?: Record<string, unknown>): Promise<Answer> {
    return JSON.parse(await this.use(tool, input)) as Answer;
  }
}
