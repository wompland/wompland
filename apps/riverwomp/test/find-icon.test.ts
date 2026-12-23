import { afterEach, describe, expect, it, vi } from 'vitest';

import { findIcon } from '../src/icons/find-icon.ts';
import { PNG, PNG_ICON } from './support/icons.ts';

const SITE = 'https://a.example';
const OWN = 'https://a.example/favicon.ico';
const SERVICE = 'https://icons.duckduckgo.com/ip3/a.example.ico';
const FOUND = { kind: 'image', image: PNG_ICON };

type Answer = { status: number; body?: string | Buffer } | Error;

/** What the finder says when each address answers so, and the addresses it asked. */
async function find(answers: Record<string, Answer>, site = SITE, mayAskService = true) {
  const asked: string[] = [];
  const outbound = vi.fn(async (url: string) => {
    asked.push(url);
    const answer = answers[url];
    if (answer === undefined) throw new Error(`asked for ${url}`);
    if (answer instanceof Error) throw answer;
    return new Response(answer.body as BodyInit, { status: answer.status });
  });
  const stop = new AbortController().signal;
  const answer = await findIcon({ site, mayAskService }, { outbound, userAgent: 'River', stop });
  return { answer, asked };
}

const ok = (body: string | Buffer) => ({ status: 200, body });

describe('findIcon', () => {
  it('takes the site’s own icon and asks no one else', async () => {
    expect(await find({ [OWN]: ok(PNG) })).toEqual({ answer: FOUND, asked: [OWN] });
  });

  it.each([
    ['image/x-icon', '\0\0\x01\0\x01\0\x10\x10\0\0\x01\0'],
    ['image/gif', 'GIF89a\x10\0\x10\0\0\0'],
    ['image/jpeg', '\xff\xd8\xff\xe0\0\x10JFIF\0\x01'],
    ['image/webp', 'RIFF\x24\0\0\0WEBPVP8 '],
  ])('knows an %s by its bytes', async (type, head) => {
    const { answer } = await find({ [OWN]: ok(Buffer.from(head, 'latin1')) });
    expect(answer).toMatchObject({ kind: 'image', image: { type } });
  });

  it.each<[string, Answer]>([
    ['has none', { status: 404 }],
    ['sends a page instead', ok('<!doctype html><p>Not here')],
    ['sends an SVG, which could hold a script', ok('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['sends more than an icon needs', ok(Buffer.concat([PNG, Buffer.alloc(200 * 1024)]))],
    ['cannot be reached', new Error('fetch failed')],
  ])('asks the icon service when the site %s', async (_case, own) => {
    const { answer, asked } = await find({ [OWN]: own, [SERVICE]: ok(PNG) });
    expect(answer).toEqual(FOUND);
    expect(asked).toEqual([OWN, SERVICE]);
  });

  it('asks only the site itself when the icon service may not learn of it', async () => {
    const { answer, asked } = await find({ [OWN]: { status: 404 } }, SITE, false);
    expect(answer).toEqual({ kind: 'none' });
    expect(asked).toEqual([OWN]);
  });

  it('says a site has none when the icon service knows none either', async () => {
    const { answer } = await find({ [OWN]: { status: 404 }, [SERVICE]: { status: 404 } });
    expect(answer).toEqual({ kind: 'none' });
  });

  it('leaves the question open when the site is in trouble and the service knows no icon', async () => {
    const { answer } = await find({ [OWN]: { status: 503 }, [SERVICE]: { status: 404 } });
    expect(answer).toEqual({ kind: 'failed' });
  });

  it.each<[string, Answer]>([
    ['cannot be reached', new Error('fetch failed')],
    ['is in trouble', { status: 503 }],
    ['has had enough', { status: 429 }],
  ])('leaves the question open when the icon service %s', async (_case, service) => {
    const { answer } = await find({ [OWN]: { status: 404 }, [SERVICE]: service });
    expect(answer).toEqual({ kind: 'failed' });
  });

  it.each(['http://localhost:8080', 'http://192.168.0.7', 'http://[::1]:80'])(
    'never tells the icon service about %s',
    async (site) => {
      const { answer, asked } = await find({ [`${site}/favicon.ico`]: { status: 404 } }, site);
      expect(answer).toEqual({ kind: 'none' });
      expect(asked).toHaveLength(1);
    },
  );
});

describe('a slow address', () => {
  afterEach(() => vi.restoreAllMocks());

  it('gives up on an address that never answers', async () => {
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort());
    const outbound = vi.fn((_url: string, init?: RequestInit) =>
      init?.signal?.aborted ? Promise.reject(new Error('aborted')) : new Promise<never>(() => {}),
    );
    const stop = new AbortController().signal;
    expect(
      await findIcon({ site: SITE, mayAskService: true }, { outbound, userAgent: 'River', stop }),
    ).toEqual({
      kind: 'failed',
    });
  });
});
