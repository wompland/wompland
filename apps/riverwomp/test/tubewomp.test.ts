import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ownerId } from '../src/owner.ts';
import { closeConnections } from './support/close-connections.ts';
import { openConfig } from './support/config.ts';
import { seed, setup } from './support/http-app.ts';
import { browserOf, headerSignIn } from './support/sign-in.ts';

const BLOGROLL = {
  title: 'Blogs & <friends>',
  slug: 'my_blogroll.opml',
  url: 'https://tube.example/p/ada/my_blogroll.opml',
};
const NEWS = { title: 'News', slug: 'news', url: 'https://tube.example/p/ada/news' };

let tubewomp: Server;
let tubewompUrl: string;
let answer: { status: number; body: string };
let asked: (string | undefined)[];

beforeEach(async () => {
  answer = { status: 200, body: JSON.stringify({ lists: [BLOGROLL, NEWS] }) };
  asked = [];
  tubewomp = closeConnections(
    createServer((req, res) => {
      asked.push(`${req.method} ${req.url} ${req.headers.authorization}`);
      res.writeHead(answer.status, { 'content-type': 'application/json' }).end(answer.body);
    }),
  );
  await new Promise<void>((resolve) => tubewomp.listen(0, '127.0.0.1', resolve));
  tubewompUrl = `http://127.0.0.1:${(tubewomp.address() as AddressInfo).port}`;
});

afterEach(() => {
  tubewomp.close();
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

describe('the lists a person publishes on TubeWomp', () => {
  it('are offered on the Add river page, asked for with the person’s own token', async () => {
    const { ada } = adasBrowser({ TUBEWOMP_URL: `${tubewompUrl}/` });
    expect(offers(await addPage(ada))).toEqual([
      { url: BLOGROLL.url, slug: 'my-blogroll', title: 'Blogs &amp; &lt;friends&gt;' },
      { url: NEWS.url, slug: 'news', title: 'News' },
    ]);
    expect(asked).toEqual(['GET /shared/opml-lists Bearer token of id-ada']);
  });

  it('are added with one click, and then no longer offered', async () => {
    const { store, ada } = adasBrowser({ TUBEWOMP_URL: tubewompUrl });
    const [first] = offers(await addPage(ada));
    expect((await ada.post('/rivers', first)).status).toBe(303);
    expect(store.rivers.listFor(ownerId('id-ada')).map((river) => river.opmlUrl)).toEqual([
      BLOGROLL.url,
    ]);
    expect(offers(await addPage(ada)).map(({ url }) => url)).toEqual([NEWS.url]);
  });

  it('have no section when RiverWomp knows no TubeWomp', async () => {
    const { ada } = adasBrowser({});
    expect(await addPage(ada)).not.toContain('TubeWomp');
    expect(asked).toEqual([]);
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
    const { ada } = adasBrowser({ TUBEWOMP_URL: tubewompUrl });
    const page = await addPage(ada);
    expect(page).toContain('Could not reach TubeWomp.');
    expect(offers(page)).toEqual([]);
    expect(logged).toHaveBeenCalledOnce();
    expect(String(logged.mock.calls)).not.toContain('token of');
  });
});
