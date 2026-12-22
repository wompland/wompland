import { once } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { request } from 'node:http';
import { text } from 'node:stream/consumers';

/** A page the browser ended up on, after any redirects. */
export interface Page {
  url: URL;
  status: number;
  body: string;
}

const MAX_REDIRECTS = 10;

/** What a browser sends when a person opens a page, which womps look for before they sign someone in silently. */
const PAGE_LOAD = {
  accept: 'text/html',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
};

/**
 * A person's browser, without scripts: it keeps cookies, follows redirects and
 * submits forms. All womps in a test are on localhost, where cookies do not
 * depend on the port, so there is one set of them. It does not use `fetch`,
 * which replaces the `Sec-Fetch-*` headers.
 */
export class Browser {
  readonly #cookies = new Map<string, string>();

  open(address: string | URL): Promise<Page> {
    return this.#load(new URL(address));
  }

  /** Submits a form that a page at the same origin holds. */
  submit(address: string | URL, fields: Record<string, string>): Promise<Page> {
    return this.#load(new URL(address), new URLSearchParams(fields).toString());
  }

  async #load(start: URL, form?: string): Promise<Page> {
    let url = start;
    let response = await this.#send(url, form);
    for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
      const { location } = response.headers;
      if (location === undefined) {
        return { url, status: response.statusCode ?? 0, body: await text(response) };
      }
      response.resume();
      url = new URL(location, url);
      response = await this.#send(url);
    }
    throw new Error(`Too many redirects from ${start.href}`);
  }

  /** Sends one request, which posts `form` when there is one. */
  async #send(url: URL, form?: string): Promise<IncomingMessage> {
    const cookie = [...this.#cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const posting =
      form === undefined
        ? {}
        : { origin: url.origin, 'content-type': 'application/x-www-form-urlencoded' };
    const sending = request(url, {
      method: form === undefined ? 'GET' : 'POST',
      headers: { ...PAGE_LOAD, ...posting, cookie },
    });
    sending.end(form);
    const [response] = (await once(sending, 'response')) as [IncomingMessage];
    for (const line of response.headers['set-cookie'] ?? []) this.#keep(line);
    return response;
  }

  #keep(cookie: string): void {
    const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(cookie) ?? [];
    if (value === '' || /;\s*max-age=0/i.test(cookie)) this.#cookies.delete(name);
    else this.#cookies.set(name, value);
  }
}
