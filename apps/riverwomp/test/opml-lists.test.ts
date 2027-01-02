import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { headerSignIn } from '@wompland/oidc-client/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ownerId } from '../src/owner.ts';
import { closeConnections } from './support/close-connections.ts';
import { openConfig } from './support/config.ts';
import { seed, setup } from './support/http-app.ts';
import { browserOf } from './support/sign-in.ts';

const BLOGROLL = {
  title: 'Blogs & <friends>',
  slug: 'my_blogroll.opml',
  url: 'https://tube.example/p/ada/my_blogroll.opml',
};
const NEWS = { title: 'News', slug: 'news', url: 'https://tube.example/p/ada/news' };

let womp: Server;
let wompUrl: string;
let answer: { status: number; body: string };
let asked: (string | undefined)[];

beforeEach(async () => {
  answer = { status: 200, body: JSON.stringify({ lists: [BLOGROLL, NEWS] }) };
  asked = [];
  womp = closeConnections(
    createServer((req, res) => {
      asked.push(`${req.method} ${req.url} ${req.headers.authorization}`);
      res.writeHead(answer.status, { 'content-type': 'application/json' }).end(answer.body);
    }),
  );
  await new Promise<void>((resolve) => womp.listen(0, '127.0.0.1', resolve));
  wompUrl = `http://127.0.0.1:${(womp.address() as AddressInfo).port}`;
});

afterEach(() => {
  womp.close();
  vi.restoreAllMocks();
});

function adasBrowser(env: Record<string, string>) {
  const store = seed();
  const { app } = setup({ store, config: openConfig(env), signIn: headerSignIn });
  return { store, ada: browserOf(app, 'id-ada') };
}

async function addPage(browser: ReturnType<typeof browserOf>): Promise<string> {
  const res = await browser.get('/rivers/new');
  expect(res.status).toBe(200);
  const page = (await res.text()).replace(/\s+/g, ' ');
  expect(page).toContain('<form class="flex flex-col gap-5" method="post" action="/rivers">');
  return page;
}

/** What each one-click form would post. */
function offers(page: string): Record<string, string>[] {
  const forms = [...page.matchAll(/<form method="post" action="\/rivers">(.*?)<\/form>/g)];
  return forms.map(([, body = '']) => {
    const fields = [...body.matchAll(/name="(\w+)" value="([^"]*)"/g)];
    return Object.fromEntries(fields.map(([, name = '', value = '']) => [name, value]));
  });
}

describe('the lists a person publishes on another womp', () => {
  it('are offered on the Add river page, asked for with a token for that person and womp', async () => {
    const { ada } = adasBrowser({ TUBEWOMP_URL: `${wompUrl}/` });
    expect(offers(await addPage(ada))).toEqual([
      { url: BLOGROLL.url, slug: 'my-blogroll', title: 'Blogs &amp; &lt;friends&gt;' },
      { url: NEWS.url, slug: 'news', title: 'News' },
    ]);
    expect(asked).toEqual(['GET /shared/opml-lists Bearer tubewomp.titles.read for id-ada']);
  });

  it('are added with one click, and then no longer offered', async () => {
    const { store, ada } = adasBrowser({ TUBEWOMP_URL: wompUrl });
    const [first] = offers(await addPage(ada));
    expect((await ada.post('/rivers', first)).status).toBe(303);
    expect(store.rivers.listFor(ownerId('id-ada')).map((river) => river.opmlUrl)).toEqual([
      BLOGROLL.url,
    ]);
    expect(offers(await addPage(ada)).map(({ url }) => url)).toEqual([NEWS.url]);
  });

  it('are added as private rivers when they are private themselves', async () => {
    answer.body = JSON.stringify({ lists: [{ ...NEWS, private: true }] });
    const { store, ada } = adasBrowser({ OPMLWOMP_URL: wompUrl });
    const page = await addPage(ada);
    expect(page).toContain('(private)');
    await ada.post('/rivers', offers(page)[0]);
    expect(store.rivers.listFor(ownerId('id-ada'))).toMatchObject([
      { opmlUrl: NEWS.url, isPrivate: true },
    ]);
  });

  it('have no section when RiverWomp knows no such womp', async () => {
    const { ada } = adasBrowser({});
    expect(await addPage(ada)).not.toMatch(/Your \w+ lists/);
    expect(asked).toEqual([]);
  });

  it('are offered for OpmlWomp and TubeWomp, even when one of them is down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { ada } = adasBrowser({ OPMLWOMP_URL: wompUrl, TUBEWOMP_URL: 'http://127.0.0.1:1' });
    const page = await addPage(ada);
    expect(page).toContain('Your OpmlWomp lists');
    expect(page).toContain('Could not reach TubeWomp.');
    expect(offers(page)).toHaveLength(2);
  });

  it.each([
    ['an error', { status: 500, body: 'oops' }],
    ['something that is not a list of lists', { status: 200, body: '{"lists":[{"title":1}]}' }],
    [
      'a list at an address that is not on the web',
      { status: 200, body: JSON.stringify({ lists: [{ ...NEWS, url: 'javascript:alert(1)' }] }) },
    ],
  ])('leave the form working when TubeWomp answers with %s', async (_what, reply) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    answer = reply;
    const { ada } = adasBrowser({ TUBEWOMP_URL: wompUrl });
    const page = await addPage(ada);
    expect(page).toContain('Could not reach TubeWomp.');
    expect(offers(page)).toEqual([]);
    expect(logged).toHaveBeenCalledOnce();
    expect(String(logged.mock.calls)).not.toContain('titles.read for');
  });
});
