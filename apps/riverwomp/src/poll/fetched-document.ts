import { LIST_GONE_ERROR } from '../db/problems.ts';
import type { FetchRequest } from '../fetch.ts';
import { tryParseOpml } from '../parse/opml.ts';
import type { FetchResult, ParsedOpml } from '../types.ts';

export type FetchedDocument = Extract<FetchResult, { kind: 'ok' }>;

/** Validators the server sent with a stored copy. */
interface Stored {
  etag: string | null;
  lastModified: string | null;
}

/**
 * Validators are only sent once a good copy is stored, so a 304 never hides the
 * first fetch.
 */
export function conditionalRequest(
  url: string,
  accept: string,
  stored: Stored | undefined,
): FetchRequest {
  return {
    url,
    accept,
    etag: stored?.etag ?? null,
    lastModified: stored?.lastModified ?? null,
  };
}

/** The response's cache validators, to send back on the next conditional GET. */
export function validators(result: FetchedDocument): {
  etag?: string;
  lastModified?: string;
} {
  const out: { etag?: string; lastModified?: string } = {};
  if (result.etag) out.etag = result.etag;
  if (result.lastModified) out.lastModified = result.lastModified;
  return out;
}

/** An OPML document: fetched in full, or the stored copy after a 304. */
export interface OpmlDocument {
  opml: ParsedOpml;
  fetched?: FetchedDocument;
}

/** What a list or include fetch gave, or why it gave nothing usable. */
export function readOpml(
  result: FetchResult,
  stored: ParsedOpml | null | undefined,
): OpmlDocument | Error {
  if (result.kind === 'not-modified')
    return stored ? { opml: stored } : new Error('HTTP 304 with no copy stored');
  if (result.kind === 'gone') return new Error(LIST_GONE_ERROR);
  if (result.kind === 'error') return new Error(result.message);
  const opml = tryParseOpml(result.body, result.finalUrl);
  return opml instanceof Error ? opml : { opml, fetched: result };
}
