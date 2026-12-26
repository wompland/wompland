import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { NetNewsWire } from '../../../apps/readerwomp/test/net-news-wire.ts';
import { Operator } from './operator.ts';
import type { RunningApp } from './running-app.ts';
import { freeAddress } from './running-app.ts';

/** ReaderWomp and the two womps it is built on, each knowing the others. */
export async function addReaderWomps(
  operator: Operator,
  readerSettings: Record<string, string> = {},
): Promise<Record<'opmlWomp' | 'riverWomp' | 'readerWomp', RunningApp>> {
  const riverAddress = await freeAddress();
  const readerAddress = await freeAddress();
  // The womps and feeds of a test are on this machine.
  const ALLOW_PRIVATE_NETWORKS = 'true';
  const opmlWomp = await operator.add('opmlwomp', {
    RIVERWOMP_URL: riverAddress,
    RIVERWOMP_CLIENT_ID: `${riverAddress}/auth/client.json`,
    READERWOMP_URL: readerAddress,
    ALLOW_PRIVATE_NETWORKS,
  });
  const riverWomp = await operator.add('riverwomp', {
    APP_URL: riverAddress,
    OPMLWOMP_URL: opmlWomp.address,
    READERWOMP_URL: readerAddress,
    ALLOW_PRIVATE_NETWORKS,
  });
  const readerWomp = await operator.add('readerwomp', {
    APP_URL: readerAddress,
    OPMLWOMP_URL: opmlWomp.address,
    RIVERWOMP_URL: riverWomp.address,
    ALLOW_PRIVATE_NETWORKS,
    ...readerSettings,
  });
  await operator.approve(opmlWomp);
  return { opmlWomp, riverWomp, readerWomp };
}

export interface ReaderInAnApp {
  app: NetNewsWire;
  stop: () => Promise<void>;
}

/**
 * Someone who has read a public list in NetNewsWire for a while, which RiverWomp and ReaderWomp
 * then ask about every five minutes. Right after a list is linked, ReaderWomp asks more often.
 */
export async function startReaderInAnApp(): Promise<ReaderInAnApp> {
  const folder = await mkdtemp(join(tmpdir(), 'reader-'));
  const database = join(folder, 'readerwomp.db');
  const operator = await Operator.start();
  const stop = async () => {
    await operator.stop();
    await rm(folder, { recursive: true });
  };
  try {
    const womps = await addReaderWomps(operator, { READERWOMP_DB: database });
    const reader = womps.readerWomp.address;
    await linkPublicList(operator, womps);
    pretendLinkedLongAgo(database);
    const app = new NetNewsWire(
      (path, init) => fetch(`${reader}/api/greader.php${path}`, init),
      await newAppPassword(operator, reader),
    );
    await app.signIn();
    await app.refresh();
    return { app, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

async function linkPublicList(
  operator: Operator,
  { opmlWomp, readerWomp }: Record<'opmlWomp' | 'readerWomp', RunningApp>,
): Promise<void> {
  const { browser } = operator;
  // Opening it signs her in.
  await browser.open(opmlWomp.address);
  const list = await browser.submit(`${opmlWomp.address}/lists`, { title: 'Blogs', slug: 'blogs' });
  const setup = `${readerWomp.address}/setup`;
  await operator.agree(await browser.open(`${readerWomp.address}/auth/connect?return_to=/setup`));
  await browser.submit(`${setup}/list`, { list: list.url.pathname.split('/')[2]! });
}

function pretendLinkedLongAgo(database: string): void {
  const db = new DatabaseSync(database, { timeout: 5_000 });
  const { changes } = db.prepare('UPDATE linked_lists SET followed_at = 0').run();
  db.close();
  if (changes !== 1) throw new Error(`${changes} lists are linked`);
}

async function newAppPassword({ browser }: Operator, reader: string): Promise<string> {
  const { body } = await browser.submit(`${reader}/settings/app-passwords`, {
    name: 'NetNewsWire',
  });
  const password = /select-all">([\da-z-]{34})</.exec(body)?.[1];
  if (password === undefined) throw new Error(`ReaderWomp shows no password:\n${body}`);
  return password;
}

export interface Blog {
  feedUrl: string;
  publish: (title: string) => void;
  stop: () => void;
}

/**
 * A blog on this machine with `posts` posts of yesterday, that takes a while to answer. It names
 * an rssCloud server that never does.
 */
export async function startSlowBlog(posts: number, answersAfterMs: number): Promise<Blog> {
  const pubDate = new Date(Date.now() - 24 * 60 * 60_000).toUTCString();
  const item = (title: string) =>
    `<item><title>${title}</title><guid>${title}</guid><pubDate>${pubDate}</pubDate></item>`;
  const items = Array.from({ length: posts }, (_, n) => item(`Post ${n}`));
  const server = createServer((request, response) => {
    if (request.url === '/cloud') return;
    void delay(answersAfterMs).then(() =>
      response.end(`<rss><channel><title>A blog</title>${cloud}${items.join('')}</channel></rss>`),
    );
  }).listen(0);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const cloud = `<cloud domain="localhost" port="${port}" path="/cloud" registerProcedure="" protocol="http-post"/>`;
  return {
    feedUrl: `http://localhost:${port}/feed`,
    publish: (title) => void items.push(item(title)),
    stop: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
