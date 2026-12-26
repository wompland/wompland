import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openStore, type Store } from '../src/db/store.ts';
import { Clock } from '../src/poll/clock.ts';
import { Poller } from '../src/poll/poller.ts';
import { createPush } from '../src/push/index.ts';
import { closeConnections } from './support/close-connections.ts';
import { openConfig } from './support/config.ts';
import { ada, draft } from './support/private-river.ts';

type Answer = { status?: number; body?: string };

/** Answers each path. One that is not here never answers, as a server that hangs. */
let answers: Record<string, () => Answer | Promise<Answer>>;
let asked: string[];
let server: Server;
let base: string;
let store: Store;
let poller: Poller;

const feed = (title: string, cloud = '') => ({
  body: `<rss version="2.0"><channel><title>F</title>${cloud}<item><guid>${title}</guid><title>${title}</title></item></channel></rss>`,
});
const list = (names: string[], cloud = '') => ({
  body:
    `<opml version="2.0" xmlns:source="https://source.scripting.com/"><head>${cloud}</head><body>` +
    `${names.map((name) => `<outline text="${name}" xmlUrl="${base}/${name}"/>`).join('')}</body></opml>`,
});
const titlesOf = (name: string) =>
  store.items
    .forRiver(`${base}/list`, 100)
    .filter(({ feedUrl }) => feedUrl === `${base}/${name}`)
    .map(({ title }) => title);
const readNewFeed = (name: string) =>
  poller.readNewFeed(store.rivers.listFor(ada)[0]!, `${base}/${name}`);

beforeEach(async () => {
  asked = [];
  answers = { '/list': () => list([]) };
  server = createServer((req, res) => {
    asked.push(req.url!);
    void Promise.resolve(answers[req.url!]?.()).then((answer) => {
      if (answer) res.writeHead(answer.status ?? 200).end(answer.body);
    });
  }).listen(0, '127.0.0.1');
  closeConnections(server);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  store = openStore(':memory:');
  const config = {
    ...openConfig({ ALLOW_PRIVATE_NETWORKS: 'true' }),
    publicUrl: 'https://river.example',
  };
  const log = () => {};
  const push = createPush({ store, config, log, onNotify: () => {} });
  poller = new Poller({ store, config, push, clock: new Clock(), log, onFeedUpdated: () => {} });
  store.rivers.create(ada, draft('mine', `${base}/list`, true));
  store.lists.sync(store.rivers.opmlUrls(), new Date().toISOString());
});

afterEach(async () => {
  server.close();
  server.closeAllConnections();
  await poller.stop();
  store.close();
});

describe('reading a feed that a list just got', () => {
  it('does not wait for a cloud server that the list or the feed names', async () => {
    const { port } = new URL(base);
    const inFeed = `<cloud domain="127.0.0.1" port="${port}" path="/cloud-of-feed" registerProcedure="" protocol="http-post"/>`;
    const inList = `<source:cloud>${base}/cloud-of-list</source:cloud>`;
    answers['/list'] = () => list(['new'], inList);
    answers['/new'] = () => feed('One', inFeed);
    await readNewFeed('new');
    expect(titlesOf('new')).toEqual(['One']);
    await vi.waitFor(() =>
      expect(asked).toEqual(expect.arrayContaining(['/cloud-of-list', '/cloud-of-feed'])),
    );
  });

  it('does not wait for another feed', async () => {
    answers['/list'] = () => list(['hangs', 'new']);
    answers['/new'] = () => feed('One');
    await readNewFeed('new');
    expect(titlesOf('new')).toEqual(['One']);
    expect(asked).toContain('/hangs');
  });

  it('reads one again that failed when it was in the list before', async () => {
    answers['/list'] = () => list(['new']);
    answers['/new'] = () => ({ status: 503 });
    await readNewFeed('new');
    answers['/list'] = () => list([]);
    await poller.refreshList(`${base}/list`);
    answers['/list'] = () => list(['new']);
    answers['/new'] = () => feed('One');
    await readNewFeed('new');
    expect(titlesOf('new')).toEqual(['One']);
  });

  it('reads the list again when its first reading began before the feed was in it', async () => {
    const mayAnswer = Promise.withResolvers<void>();
    answers['/list'] = async () => {
      answers['/list'] = () => list(['new']);
      await mayAnswer.promise;
      return list([]);
    };
    answers['/new'] = () => feed('One');
    void poller.refreshList(`${base}/list`);
    await vi.waitFor(() => expect(asked).toEqual(['/list']));
    const reading = readNewFeed('new');
    mayAnswer.resolve();
    await reading;
    expect(titlesOf('new')).toEqual(['One']);
  });

  it('asks for no feed that is not in the list', async () => {
    await readNewFeed('elsewhere');
    expect(asked).toEqual(['/list']);
  });
});
