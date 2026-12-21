import assert from 'node:assert/strict';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { afterEach, describe, it } from 'node:test';

import type { Url } from '@wompland/domain';

import { loadConfig } from '../src/config.ts';
import { fetchProblems, type Problem } from '../src/problems.ts';
import { failingText, goneText } from '../src/ui/problem-text.ts';

const FEED = 'https://a.example/rss' as Url;
const SINCE = '2026-12-01T00:00:00.000Z';
const FAILING = {
  url: FEED,
  readAs: 'feed',
  kind: 'failing',
  error: 'HTTP 404',
  failures: 5,
  since: SINCE,
};
const MOVED = { url: FEED, readAs: 'feed', kind: 'moved', movedTo: 'https://b.example/rss' };

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

async function serve(listener: RequestListener): Promise<string> {
  const started = createServer(listener);
  server = started;
  await new Promise<void>((resolve) => started.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(started.address() as AddressInfo).port}`;
}

const answering = (body: string, status = 200) =>
  serve((_, res) => res.writeHead(status).end(body));
const ask = (origin: string) => fetchProblems(origin, [FEED], 'Test');

describe('fetchProblems', () => {
  it('sends the addresses and reads what is wrong with them', async () => {
    let request = '';
    const origin = await serve((req, res) => {
      const gone = { url: FEED, readAs: 'list', kind: 'gone', since: null };
      void text(req).then((body) => {
        request = `${req.method} ${req.url} ${body}`;
        res.end(JSON.stringify({ problems: [FAILING, gone, MOVED] }));
      });
    });

    const problems = await ask(origin);

    assert.equal(request, `POST /api/problems {"urls":["${FEED}"]}`);
    assert.deepEqual(problems, [
      { ...FAILING, since: new Date(SINCE) },
      { url: FEED, readAs: 'list', kind: 'gone', since: null },
      MOVED,
    ]);
  });

  it('leaves out a move to anything but a web address', async () => {
    const targets = ['javascript:alert(1)', 'ftp://b.example/', 'https://me:secret@b.example/', ''];
    const problems = targets.map((movedTo) => ({ ...MOVED, movedTo }));
    assert.deepEqual(await ask(await answering(JSON.stringify({ problems }))), []);
  });

  it('refuses an answer it cannot use', async () => {
    const bad = [
      'not JSON',
      '{}',
      JSON.stringify({ problems: [{ ...FAILING, since: 'yesterday' }] }),
      JSON.stringify({ problems: [{ ...FAILING, kind: 'other' }] }),
    ];
    for (const body of bad) {
      await assert.rejects(ask(await answering(body)));
      server?.close();
    }
  });

  it('refuses an error and a redirect', async () => {
    await assert.rejects(ask(await answering('{"problems":[]}', 500)), /answered 500/);
    server?.close();
    await assert.rejects(
      ask(await serve((_, res) => res.writeHead(307, { location: '/x' }).end())),
    );
  });

  it('does not wait long for an answer', async () => {
    const origin = await serve(() => {});
    const started = performance.now();
    await assert.rejects(ask(origin), { name: 'TimeoutError' });
    assert.ok(performance.now() - started < 3_000);
  });
});

describe('what the page says is wrong', () => {
  const now = new Date('2026-12-21T12:00:00.000Z');
  const failing = (error: string, readAs: Problem['readAs'] = 'feed') =>
    failingText({ url: FEED, readAs, kind: 'failing', error, failures: 7, since: null }, now);

  it('is in plain words for the errors RiverWomp commonly has', () => {
    const cases: [string, RegExp][] = [
      ['HTTP 404', /^Page not found,/],
      ['HTTP 403', /refuses access/],
      ['HTTP 503', /server error/],
      ['The operation was aborted due to timeout', /too long/],
      ['UND_ERR_CONNECT_TIMEOUT', /too long/],
      ['ENOTFOUND', /cannot be found/],
      ['ECONNREFUSED', /cannot be reached/],
      ['CERT_HAS_EXPIRED', /certificate/],
      ['Got an HTML page, not the document requested (Accept: x)', /^A web page, not a feed,/],
      ['Unparseable feed: not a feed: root is <opml>', /^Not a feed,/],
      ['HTTP 418', /^HTTP 418,/],
    ];
    for (const [error, words] of cases) assert.match(failing(error), words);
    assert.match(failing('Not OPML: root is <rss>', 'list'), /^Not an OPML list,/);
  });

  it('says for how long, or on how many checks when the start is not known', () => {
    const since = (time: string) =>
      failingText(
        {
          url: FEED,
          readAs: 'feed',
          kind: 'failing',
          error: 'HTTP 404',
          failures: 7,
          since: new Date(time),
        },
        now,
      );
    assert.equal(since('2026-12-15T11:00:00.000Z'), 'Page not found, failing for 6 days');
    assert.equal(since('2026-12-20T12:00:00.000Z'), 'Page not found, failing for 1 day');
    assert.equal(since('2026-12-21T09:00:00.000Z'), 'Page not found, failing for 3 hours');
    assert.equal(
      since('2026-12-21T12:30:00.000Z'),
      'Page not found, failing for less than an hour',
    );
    assert.equal(failing('HTTP 404'), 'Page not found, failing on the last 7 checks');
    assert.equal(goneText(null, now), 'Removed for good by its site');
  });
});

describe('RIVERWOMP_URL', () => {
  const originFrom = (url: string) =>
    loadConfig({ OPMLWOMP_OPEN: '1', RIVERWOMP_URL: url }).riverWompOrigin;

  it('gives RiverWomp’s origin, and may be left out', () => {
    assert.equal(originFrom('https://river.example/'), 'https://river.example');
    assert.equal(originFrom(''), undefined);
    assert.throws(() => originFrom('river.example'), /RIVERWOMP_URL must be/);
  });
});
