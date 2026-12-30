import { readFileSync } from 'node:fs';
import type { HtmlDocument, Url } from '@wompland/domain';
import type { RunContext } from './transformers/index.ts';

export function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

export function htmlFixture(name: string, url: string): HtmlDocument {
  return { url: url as Url, html: fixture(name) };
}

export interface StubPage {
  body: string;
  status?: number;
  /** Where a redirect lands. */
  finalUrl?: string;
  /** What the redirect answers when it is not followed. */
  redirectStatus?: number;
}

/** A RunContext whose fetch serves `pages` by URL, and 404 for anything else. */
export function stubContext(
  pages: Record<string, StubPage | string>,
): RunContext & { requested: string[] } {
  const requested: string[] = [];
  const fetchStub = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input instanceof Request ? input.url : input);
    requested.push(url);
    const stub = pages[url];
    const page = typeof stub === 'string' ? { body: stub } : stub;
    if (page?.finalUrl !== undefined && init?.redirect === 'manual') {
      const headers = { location: page.finalUrl };
      return Promise.resolve(new Response(null, { status: page.redirectStatus ?? 302, headers }));
    }
    const response = new Response(page?.body ?? 'Not found', {
      status: page?.status ?? (page ? 200 : 404),
    });
    Object.defineProperty(response, 'url', { value: page?.finalUrl ?? url });
    return Promise.resolve(response);
  };
  return { fetch: fetchStub, signal: new AbortController().signal, requested };
}
