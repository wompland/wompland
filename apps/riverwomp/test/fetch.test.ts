import { serve, type ServerType } from '@hono/node-server';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ACCEPT, fetchDocument } from '../src/fetch.ts';
import { createOutboundFetch } from '../src/net/outbound.ts';
import { closeConnections } from './support/close-connections.ts';

const limits = {
  outbound: createOutboundFetch(() => false),
  userAgent: 'test',
  timeoutMs: 2000,
  maxBytes: 1024,
};
let server: ServerType;
let base = '';

/** Behaves like outpost: OPML only for clients that ask for text/x-opml. */
function negotiatingServer(): Hono {
  const app = new Hono();
  app.get('/list.opml', (c) => {
    if (c.req.header('if-none-match') === '"v1"') return c.body(null, 304);
    if (!c.req.header('accept')?.includes('text/x-opml')) return c.html('<html></html>');
    c.header('etag', '"v1"');
    return c.body('<opml version="2.0"/>', 200, { 'content-type': 'text/x-opml' });
  });
  app.get('/mislabelled', (c) =>
    c.html('<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"/>'),
  );
  app.get('/big', (c) => c.body('x'.repeat(4096), 200, { 'content-type': 'text/xml' }));
  app.get('/latin1', (c) =>
    c.body(
      Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><t>caf\xe9</t>', 'latin1'),
      200,
      {
        'content-type': 'text/xml',
      },
    ),
  );
  app.get('/commented-feed', (c) =>
    c.body(`${'<!--x-->'.repeat(500)}<rss version="2.0"/>`, 200, {
      'content-type': 'text/xml',
    }),
  );
  app.get('/commented-page', (c) =>
    c.html('\ufeff <!-- a --> <!---->\n<!DOCTYPE html><html></html>'),
  );
  app.get('/gone', (c) => c.body('removed', 410));
  // Redirects with the status in the path, to the `to` query parameter as given.
  app.get('/redirect/:status', (c) =>
    c.body(null, Number(c.req.param('status')) as 301, { location: c.req.query('to') ?? '' }),
  );
  app.get('/throttled/:status/:retryAfter', (c) => {
    const headers: Record<string, string> = {
      'retry-after': decodeURIComponent(c.req.param('retryAfter')),
      date: 'Fri, 13 Nov 2026 12:00:00 GMT',
    };
    return c.body('slow down', Number(c.req.param('status')) as 429, headers);
  });
  return app;
}

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = serve({ fetch: negotiatingServer().fetch, port: 0 }, (info) => {
      base = `http://127.0.0.1:${info.port}`;
      resolve();
    });
  });
  closeConnections(server);
});
afterAll(() => void server.close());

describe('fetchDocument', () => {
  it('gets OPML from a negotiating server by asking for text/x-opml', async () => {
    const result = await fetchDocument({ url: `${base}/list.opml`, accept: ACCEPT.opml }, limits);
    expect(result).toMatchObject({
      kind: 'ok',
      etag: '"v1"',
      contentType: 'text/x-opml',
    });
  });

  it('reports HTML as an error instead of parsing it', async () => {
    const result = await fetchDocument({ url: `${base}/list.opml`, accept: '*/*' }, limits);
    expect(result).toMatchObject({
      kind: 'error',
      message: 'Got an HTML page, not the document requested (Accept: */*)',
    });
  });

  it('reports HTML that hides behind leading comments', async () => {
    const result = await fetchDocument(
      { url: `${base}/commented-page`, accept: ACCEPT.feed },
      limits,
    );
    expect(result).toMatchObject({ kind: 'error' });
  });

  it('judges a feed behind hundreds of comments', async () => {
    const result = await fetchDocument(
      { url: `${base}/commented-feed`, accept: ACCEPT.feed },
      { ...limits, maxBytes: 64 * 1024 },
    );
    expect(result).toMatchObject({ kind: 'ok' });
  });

  it('keeps a real feed that a server mislabels as text/html', async () => {
    const result = await fetchDocument({ url: `${base}/mislabelled`, accept: ACCEPT.feed }, limits);
    expect(result).toMatchObject({ kind: 'ok' });
  });

  it('returns not-modified for a matching etag', async () => {
    const request = { url: `${base}/list.opml`, accept: ACCEPT.opml, etag: '"v1"' };
    expect(await fetchDocument(request, limits)).toEqual({ kind: 'not-modified' });
  });

  it('reports a 410 as gone, not as an error', async () => {
    const result = await fetchDocument({ url: `${base}/gone`, accept: ACCEPT.feed }, limits);
    expect(result).toEqual({ kind: 'gone' });
  });

  it('refuses bodies over the size limit', async () => {
    const result = await fetchDocument({ url: `${base}/big`, accept: ACCEPT.feed }, limits);
    expect(result).toMatchObject({
      kind: 'error',
      message: expect.stringContaining('larger'),
    });
  });

  it('decodes the charset the XML declaration names', async () => {
    const result = await fetchDocument({ url: `${base}/latin1`, accept: ACCEPT.feed }, limits);
    expect(result.kind === 'ok' && result.body).toContain('café');
  });

  it.each([
    ['seconds on a 429', '429/120', 120_000],
    [
      'a date on a 503, measured from the response’s own Date',
      `503/${encodeURIComponent('Fri, 13 Nov 2026 13:00:00 GMT')}`,
      3_600_000,
    ],
    ['a date already past', `429/${encodeURIComponent('Fri, 13 Nov 2026 11:00:00 GMT')}`, 0],
  ])('reports the wait a server asks for in Retry-After: %s', async (_what, path, wait) => {
    const result = await fetchDocument({ url: `${base}/throttled/${path}`, accept: '*/*' }, limits);
    expect(result).toMatchObject({ kind: 'error', retryAfterMs: wait });
  });

  it.each([
    ['an unreadable value', '429/soon'],
    ['a status that is not throttling', '404/60'],
  ])('reports no wait for %s', async (_what, path) => {
    const result = await fetchDocument({ url: `${base}/throttled/${path}`, accept: '*/*' }, limits);
    expect(result).toMatchObject({ kind: 'error' });
    expect(result).not.toHaveProperty('retryAfterMs');
  });
});

/** A path that answers `status` with a Location of `to`, which may itself redirect. */
const redirect = (status: number, to: string) => `/redirect/${status}?to=${encodeURIComponent(to)}`;

describe('fetchDocument across redirects', () => {
  const feed = '/mislabelled';
  const fetchPath = (path: string) =>
    fetchDocument({ url: `${base}${path}`, accept: ACCEPT.feed }, limits);

  it.each([301, 308])('reports where a %i moved the document', async (status) => {
    const result = await fetchPath(redirect(status, feed));
    expect(result).toMatchObject({
      kind: 'ok',
      movedTo: `${base}${feed}`,
      finalUrl: `${base}${feed}`,
    });
  });

  it('follows a chain of permanent redirects to its end', async () => {
    const result = await fetchPath(redirect(308, redirect(301, feed)));
    expect(result).toMatchObject({ movedTo: `${base}${feed}` });
  });

  it('ends the move at the first redirect that is not permanent', async () => {
    const moved = redirect(302, feed);
    const result = await fetchPath(redirect(301, moved));
    expect(result).toMatchObject({ movedTo: `${base}${moved}`, finalUrl: `${base}${feed}` });
  });

  it.each([302, 303, 307])('reports no move for a %i', async (status) => {
    const result = await fetchPath(redirect(status, feed));
    expect(result).toMatchObject({ kind: 'ok', finalUrl: `${base}${feed}` });
    expect(result).not.toHaveProperty('movedTo');
  });

  it('resolves a relative Location against the hop that sent it', async () => {
    const result = await fetchPath(redirect(301, '../mislabelled'));
    expect(result).toMatchObject({ movedTo: `${base}${feed}` });
  });

  it('sends the stored validators to the first hop only', async () => {
    const url = `${base}${redirect(301, '/list.opml')}`;
    const result = await fetchDocument({ url, accept: ACCEPT.opml, etag: '"v1"' }, limits);
    expect(result).toMatchObject({ kind: 'ok', etag: '"v1"' });
  });

  it('sends every hop through the outbound guard', async () => {
    const asked: string[] = [];
    const watched = {
      ...limits,
      outbound: (url: string, init?: RequestInit) => {
        asked.push(url);
        return limits.outbound(url, init);
      },
    };
    await fetchDocument({ url: `${base}${redirect(302, feed)}`, accept: ACCEPT.feed }, watched);
    expect(asked).toEqual([`${base}${redirect(302, feed)}`, `${base}${feed}`]);
  });

  it('gives up after ten redirects', async () => {
    let path = feed;
    for (let hop = 0; hop < 11; hop++) path = redirect(302, path);
    expect(await fetchPath(path)).toEqual({ kind: 'error', message: 'More than 10 redirects' });
  });

  it('refuses a redirect to a scheme other than http and https', async () => {
    const result = await fetchPath(redirect(301, 'file:///etc/passwd'));
    expect(result).toMatchObject({ kind: 'error', message: expect.stringContaining('file:') });
  });
});
