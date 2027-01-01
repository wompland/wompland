import type { Url } from '@wompland/domain';
import { decodeBody, readLimited, type OutboundFetch } from '@wompland/outbound';
import { Parser } from 'htmlparser2';

import { cut, oneLine, PIN_LIMITS } from './pin.ts';

/** What a page says about itself, to fill in the form with. Either can be empty. */
export interface PageDetails {
  title: string;
  description: string;
}

/** Throws an `UnreadablePageError` when there is nothing to learn. */
export type ReadPageDetails = (url: Url) => Promise<PageDetails>;

/** The message says why, in words for the person. */
export class UnreadablePageError extends Error {}

/** A YouTube page is over 3 MB. */
const MAX_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 10_000;

export function pageDetailsReader(outbound: OutboundFetch, userAgent: string): ReadPageDetails {
  return async (url) => {
    let response: Response;
    let bytes: Buffer;
    try {
      response = await outbound(url, {
        headers: { accept: 'text/html, */*;q=0.1', 'user-agent': userAgent },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      bytes = await readLimited(response, MAX_BYTES);
    } catch (error) {
      throw new UnreadablePageError('That page could not be reached.', { cause: error });
    }
    if (!response.ok) {
      throw new UnreadablePageError(`That page did not open (error ${response.status}).`);
    }
    return pageDetails(decodeBody(bytes, response.headers.get('content-type') ?? ''));
  };
}

export function pageDetails(html: string): PageDetails {
  let title: string | undefined;
  let description: string | undefined;
  let isInTitle = false;
  const parser = new Parser({
    onopentag(name, { name: meta = '', content = '' }) {
      if (name === 'title' && title === undefined) {
        isInTitle = true;
        title = '';
      } else if (name === 'meta' && meta.toLowerCase() === 'description') description ??= content;
    },
    ontext(text) {
      if (isInTitle) title += text;
    },
    onclosetag(name) {
      if (name === 'title') isInTitle = false;
    },
  });
  parser.end(html);
  return {
    title: cut(oneLine(title ?? ''), PIN_LIMITS.title),
    description: cut((description ?? '').trim(), PIN_LIMITS.description),
  };
}
