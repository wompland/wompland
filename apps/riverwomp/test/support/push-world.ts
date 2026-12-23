import { createHash, createHmac } from 'node:crypto';
import { serve, type ServerType } from '@hono/node-server';
import { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach } from 'vitest';

import { openStore, type Store } from '../../src/db/store.ts';
import { createPush, type Push } from '../../src/push/index.ts';
import type { ParsedFeed } from '../../src/types.ts';
import { closeConnections } from './close-connections.ts';
import { openConfig } from './config.ts';
import { follow } from './follow.ts';

export const PUBLIC_URL = 'https://river.example';
export const LIST = 'https://lists.example/subscriptions.opml';
export const FEED = 'https://blog.example/feed.xml';
export const SELF = 'https://blog.example/feed';
export const HOUR = 60 * 60_000;
export const START = Date.parse('2026-11-12T00:00:00.000Z');

interface Received {
  form: Record<string, string>;
  userAgent: string | undefined;
}

/** The remote side: a cloud server and a hub that call River's routes back in-process. */
export const remote = {
  cloud: [] as Received[],
  hub: [] as Received[],
  cloudAccepts: true,
  cloudRefusal: 'The handler test failed.',
  hubLeaseSeconds: 3600,
  hubVerifies: true,
  unsubscribeVerified: null as boolean | null,
  /** Lists and feeds served at `/docs/<name>`, answering 304 when the ETag matches. */
  documents: {} as Record<string, string>,
  /** Documents answered with 410 Gone. */
  gone: [] as string[],
  /** Documents answered with a 301 to the document named. */
  moved: {} as Record<string, string>,
  /** Each document request, as `<name> <status>`. */
  served: [] as string[],
};

export const etagOf = (body: string) => `"${createHash('sha1').update(body).digest('hex')}"`;

let server: ServerType;

/** River's side, rebuilt before every test. */
export const world = {
  base: '',
  store: undefined as unknown as Store,
  push: undefined as unknown as Push,
  notified: [] as string[],
  logged: [] as string[],
  clock: START,
};

async function received(req: Request): Promise<Received> {
  const form = Object.fromEntries(new URLSearchParams(await req.text()));
  return { form, userAgent: req.headers.get('user-agent') ?? undefined };
}

async function echoes(path: string, params: Record<string, string>, challenge: string) {
  const res = await world.push.routes.request(`${path}?${new URLSearchParams(params)}`);
  return res.status === 200 && (await res.text()) === challenge;
}

function notifyResult(success: boolean, msg: string): string {
  return `<?xml version="1.0"?><notifyResult success="${success}" msg="${msg}"/>`;
}

function acceptsCloudReply(accept: string): boolean {
  return /application\/(xml|json)|\*\/\*/.test(accept);
}

function remoteServer(): Hono {
  const app = new Hono();
  app.post('/pleaseNotify', async (c) => {
    // Like rpc.rsscloud.io, which negotiates XML or JSON and refuses `text/xml` alone.
    if (!acceptsCloudReply(c.req.header('accept') ?? '')) return c.text('Not Acceptable', 406);
    const request = await received(c.req.raw);
    remote.cloud.push(request);
    const { path = '', url1 = '' } = request.form;
    const ok = remote.cloudAccepts && (await echoes(path, { url: url1, challenge: 'c1' }, 'c1'));
    return c.body(notifyResult(ok, ok ? 'Thanks.' : remote.cloudRefusal), 200, {
      'content-type': 'text/xml',
    });
  });
  app.post('/hub', async (c) => {
    const request = await received(c.req.raw);
    remote.hub.push(request);
    if (!remote.hubVerifies) return c.body(null, 202);
    const { form } = request;
    const ok = await echoes(
      new URL(form['hub.callback'] ?? '').pathname,
      {
        'hub.mode': form['hub.mode'] ?? '',
        'hub.topic': form['hub.topic'] ?? '',
        'hub.challenge': 'h1',
        'hub.lease_seconds': String(remote.hubLeaseSeconds),
      },
      'h1',
    );
    if (form['hub.mode'] === 'unsubscribe') remote.unsubscribeVerified = ok;
    return c.body(null, 202);
  });
  app.post('/broken', (c) => c.text('nope', 500));
  app.get('/docs/:name', (c) => {
    const name = c.req.param('name');
    const movedTo = remote.moved[name];
    if (movedTo !== undefined) {
      remote.served.push(`${name} 301`);
      return c.body(null, 301, { location: movedTo });
    }
    if (remote.gone.includes(name)) {
      remote.served.push(`${name} 410`);
      return c.body(null, 410);
    }
    const body = remote.documents[name] ?? '';
    const etag = etagOf(body);
    const status = c.req.header('if-none-match') === etag ? 304 : 200;
    remote.served.push(`${name} ${status}`);
    if (status === 304) return c.body(null, 304);
    return c.body(body, 200, { 'content-type': 'application/xml', etag });
  });
  return app;
}

/** A new process over the same database: everything held in memory is gone. */
export function restart(publicUrl: string | null = PUBLIC_URL): void {
  const config = {
    ...openConfig({ ALLOW_PRIVATE_NETWORKS: 'true' }),
    publicUrl,
    userAgent: 'River-test',
  };
  world.push = createPush({
    store: world.store,
    config,
    log: (msg) => world.logged.push(msg),
    onNotify: (url) => world.notified.push(url),
    now: () => new Date(world.clock),
  });
}

export function start(publicUrl: string | null = PUBLIC_URL): void {
  world.store = openStore(':memory:');
  follow(world.store, [LIST]);
  world.store.lists.sync([LIST], iso(0));
  listFeeds(FEED);
  restart(publicUrl);
}

/** Makes these the feeds on the list that a public river follows. */
export function listFeeds(...urls: string[]): void {
  const outlines = urls.map((xmlUrl) => ({ xmlUrl, title: 'F' }));
  world.store.lists.recordFetched(LIST, { head: {}, outlines }, iso(0));
}

export const iso = (offsetMs: number) => new Date(START + offsetMs).toISOString();
export const listHead = () => ({
  title: 'List',
  'source:cloud': `${world.base}/pleaseNotify`,
});
export const webSubFeed = (): ParsedFeed => ({
  hub: `${world.base}/hub`,
  self: SELF,
  items: [],
});
export const cloudFeed = (protocol: 'http-post' | 'xml-rpc'): ParsedFeed => ({
  cloud: { url: `${world.base}/pleaseNotify`, protocol },
  items: [],
});
/** A feed's callback path without its token: anyone can derive it. */
export const untokenedPath = (feedUrl: string) =>
  `/websub/${Buffer.from(feedUrl).toString('base64url')}`;
/** The callback River last gave the hub, which is the only place its token appears. */
export const callbackPath = () => new URL(remote.hub.at(-1)?.form['hub.callback'] ?? '').pathname;

export function verification(path: string, params: Record<string, string>) {
  const query = new URLSearchParams({
    'hub.topic': SELF,
    'hub.challenge': 'x',
    ...params,
  });
  return world.push.routes.request(`${path}?${query}`);
}

export function pushContent(body: string, signature: string | undefined, path = callbackPath()) {
  const headers: Record<string, string> = { 'content-type': 'application/rss+xml' };
  if (signature) headers['x-hub-signature'] = signature;
  return world.push.routes.request(path, { method: 'POST', body, headers });
}

export function sign(algorithm: string, body: string): string {
  const secret = world.store.subscriptions.get(FEED)?.secret ?? '';
  return `${algorithm}=${createHmac(algorithm, secret).update(body).digest('hex')}`;
}

/** Starts the remote servers once and gives every test a fresh River. */
export function usePushWorld(): void {
  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = serve({ fetch: remoteServer().fetch, port: 0 }, (info) => {
        world.base = `http://127.0.0.1:${info.port}`;
        resolve();
      });
    });
    closeConnections(server);
  });

  afterAll(() => {
    server.close();
  });

  beforeEach(() => {
    Object.assign(remote, {
      cloud: [],
      hub: [],
      cloudAccepts: true,
      cloudRefusal: 'The handler test failed.',
      hubLeaseSeconds: 3600,
      hubVerifies: true,
      unsubscribeVerified: null,
      documents: {},
      gone: [],
      moved: {},
      served: [],
    });
    world.notified = [];
    world.logged = [];
    world.clock = START;
    start();
  });
}
