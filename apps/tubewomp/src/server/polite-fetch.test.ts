import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { politeFetch } from './polite-fetch.ts';

const USER_AGENT = 'TubeWomp/9.9.9 (+https://tube.wompland.com)';
const DAY_MS = 24 * 60 * 60_000;

interface Sent {
  url: string;
  userAgent: string | null;
}

/** A fake internet: each URL answers with the response its handler makes, and every request is recorded. */
function fakeInternet(routes: Record<string, () => Response>): {
  fetch: typeof globalThis.fetch;
  sent: Sent[];
  sentTo: (url: string) => number;
} {
  const sent: Sent[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    const request = new Request(input, init);
    sent.push({ url: request.url, userAgent: request.headers.get('user-agent') });
    const route = routes[request.url];
    return Promise.resolve(
      route === undefined ? new Response('not found', { status: 404 }) : route(),
    );
  };
  return { fetch, sent, sentTo: (url) => sent.filter((request) => request.url === url).length };
}

const page =
  (body = 'page') =>
  () =>
    new Response(body);
const robots = (body: string) => () => new Response(body);
const status = (code: number) => () => new Response(null, { status: code });
const redirect = (location: string) => () =>
  new Response(null, { status: 301, headers: { location } });

function politeOver(routes: Record<string, () => Response>) {
  const internet = fakeInternet(routes);
  return { ...internet, polite: politeFetch({ userAgent: USER_AGENT, fetch: internet.fetch }) };
}

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 }));
afterEach(() => mock.timers.reset());

describe('politeFetch', () => {
  it('sends its user agent with robots.txt and page requests', async () => {
    const { polite, sent } = politeOver({
      'https://a.test/robots.txt': robots(''),
      'https://a.test/page': page(),
    });
    await polite('https://a.test/page');
    assert.deepEqual(sent, [
      { url: 'https://a.test/robots.txt', userAgent: USER_AGENT },
      { url: 'https://a.test/page', userAgent: USER_AGENT },
    ]);
  });

  it('fetches a page robots.txt allows', async () => {
    const { polite } = politeOver({
      'https://a.test/robots.txt': robots('User-agent: *\nDisallow: /private'),
      'https://a.test/page': page('hello'),
    });
    assert.equal(await (await polite('https://a.test/page')).text(), 'hello');
  });

  it('refuses a page robots.txt disallows for TubeWomp, naming the site and path', async () => {
    const { polite, sentTo } = politeOver({
      'https://a.test/robots.txt': robots('User-agent: tubewomp\nDisallow: /private'),
      'https://a.test/private/page': page(),
    });
    await assert.rejects(
      polite('https://a.test/private/page?x=1'),
      /robots\.txt at https:\/\/a\.test disallows TubeWomp from \/private\/page\?x=1/,
    );
    assert.equal(sentTo('https://a.test/private/page?x=1'), 0);
  });

  it('treats a missing robots.txt as allowing everything', async () => {
    const { polite } = politeOver({
      'https://a.test/robots.txt': status(404),
      'https://a.test/page': page('hello'),
    });
    assert.equal(await (await polite('https://a.test/page')).text(), 'hello');
  });

  it('refuses every page while robots.txt is unreachable, and asks for it again next time', async () => {
    const { polite, sentTo } = politeOver({
      'https://a.test/robots.txt': status(503),
      'https://a.test/page': page(),
    });
    await assert.rejects(
      polite('https://a.test/page'),
      /robots\.txt at https:\/\/a\.test could not be read \(HTTP 503\), so TubeWomp is not fetching \/page/,
    );
    await assert.rejects(polite('https://a.test/page'), /could not be read/);
    assert.equal(sentTo('https://a.test/robots.txt'), 2);
    assert.equal(sentTo('https://a.test/page'), 0);
  });

  it('reads robots.txt once per origin a day', async () => {
    const { polite, sentTo } = politeOver({
      'https://a.test/robots.txt': robots(''),
      'https://a.test/one': page(),
      'https://a.test/two': page(),
    });
    await polite('https://a.test/one');
    await polite('https://a.test/two');
    assert.equal(sentTo('https://a.test/robots.txt'), 1);
    mock.timers.tick(DAY_MS);
    await polite('https://a.test/one');
    assert.equal(sentTo('https://a.test/robots.txt'), 2);
  });

  it('ignores robots.txt past its first 500 KiB', async () => {
    const padding = `# ${'x'.repeat(500 * 1024)}\n`;
    const { polite } = politeOver({
      'https://a.test/robots.txt': robots(`User-agent: *\n${padding}Disallow: /`),
      'https://a.test/page': page('hello'),
    });
    assert.equal(await (await polite('https://a.test/page')).text(), 'hello');
  });

  it('refuses a redirect to a path another site disallows', async () => {
    const { polite, sentTo } = politeOver({
      'https://a.test/robots.txt': robots(''),
      'https://a.test/go': redirect('https://b.test/private'),
      'https://b.test/robots.txt': robots('User-agent: *\nDisallow: /private'),
      'https://b.test/private': page(),
    });
    await assert.rejects(
      polite('https://a.test/go'),
      /robots\.txt at https:\/\/b\.test disallows TubeWomp from \/private/,
    );
    assert.equal(sentTo('https://b.test/private'), 0);
  });

  it('answers with the URL of the last hop', async () => {
    const { polite } = politeOver({
      'https://a.test/robots.txt': robots(''),
      'https://a.test/go': redirect('/there'),
      'https://a.test/there': redirect('https://b.test/landed'),
      'https://b.test/robots.txt': robots(''),
      'https://b.test/landed': page('landed'),
    });
    const response = await polite('https://a.test/go');
    assert.equal(response.url, 'https://b.test/landed');
    assert.equal(await response.text(), 'landed');
  });

  it('answers with the redirect itself when asked not to follow it', async () => {
    const { polite, sentTo } = politeOver({
      'https://a.test/robots.txt': robots(''),
      'https://a.test/go': redirect('/there'),
      'https://a.test/there': page(),
    });
    const response = await polite('https://a.test/go', { redirect: 'manual' });
    assert.equal(response.status, 301);
    assert.equal(response.headers.get('location'), '/there');
    assert.equal(sentTo('https://a.test/there'), 0);
  });

  describe('Crawl-delay', () => {
    const delayed = {
      'https://a.test/robots.txt': robots('User-agent: *\nCrawl-delay: 5'),
      'https://a.test/one': page(),
      'https://a.test/two': page(),
      'https://b.test/robots.txt': robots(''),
      'https://b.test/one': page(),
    };

    it('waits between requests to the same site', async () => {
      const { polite, sentTo } = politeOver(delayed);
      await polite('https://a.test/one');
      const second = polite('https://a.test/two');
      await settle();
      assert.equal(sentTo('https://a.test/two'), 0);
      mock.timers.tick(5_000);
      await second;
      assert.equal(sentTo('https://a.test/two'), 1);
    });

    it('does not make another site wait', async () => {
      const { polite, sentTo } = politeOver(delayed);
      await polite('https://a.test/one');
      await polite('https://b.test/one');
      assert.equal(sentTo('https://b.test/one'), 1);
    });

    it('fails at once rather than wait more than a minute', async () => {
      const { polite, sentTo } = politeOver({
        'https://a.test/robots.txt': robots('User-agent: *\nCrawl-delay: 40'),
        'https://a.test/one': page(),
      });
      await polite('https://a.test/one');
      void polite('https://a.test/one').catch(() => {});
      await settle();
      await assert.rejects(
        polite('https://a.test/one'),
        /https:\/\/a\.test asks for 40 s between requests, and TubeWomp's next request there is allowed in 80 s/,
      );
      assert.equal(sentTo('https://a.test/one'), 1);
    });

    it('stops waiting when the caller aborts', async () => {
      const { polite } = politeOver(delayed);
      await polite('https://a.test/one');
      const controller = new AbortController();
      const second = polite('https://a.test/two', { signal: controller.signal });
      await settle();
      controller.abort();
      await assert.rejects(second, { name: 'AbortError' });
    });
  });
});
