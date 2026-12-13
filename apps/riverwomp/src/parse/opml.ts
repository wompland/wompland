import type { OpmlEntry, OpmlOutline, ParsedOpml } from '../types.ts';
import { attr, child, list, parseXml, rootElement, text } from './xml.ts';
import { escapeHtml, htmlSafeText } from './html.ts';
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_HEAD_VALUE_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_URL_LENGTH,
  withoutNul,
} from './limits.ts';
import { httpUrl } from './links.ts';

/**
 * Parses an OPML 2.0 (or 1.0) document. Throws when the text isn't OPML.
 * Feed outlines (with an `xmlUrl`) and include outlines are read from any depth, in
 * document order. `title` falls back to `text`, then to the `xmlUrl`. `xmlUrl` is
 * kept exactly as written: clients match on it. An include's `url` is resolved against
 * `baseUrl`, the URL the document was read from. Every field is held to its limit in
 * `limits.ts`, and no text holds U+0000.
 */
export function parseOpml(xml: string, baseUrl?: string): ParsedOpml {
  const [name, opml] = rootElement(parseXml(withoutNul(xml)));
  if (name !== 'opml') throw new Error(`not OPML: root is <${name}>`);
  const entries: OpmlEntry[] = [];
  collectEntries(child(opml, 'body'), { baseUrl, into: entries });
  return { head: readHead(child(opml, 'head')), entries };
}

/** {@link parseOpml}, with the reason a document is not OPML returned, not thrown. */
export function tryParseOpml(xml: string, baseUrl?: string): ParsedOpml | Error {
  try {
    return parseOpml(xml, baseUrl);
  } catch (err) {
    return new Error(`Not OPML: ${(err as Error).message}`);
  }
}

function readHead(head: unknown): Record<string, string> {
  if (typeof head !== 'object' || head === null) return {};
  const entries = Object.entries(head)
    .filter(([key]) => !key.startsWith('@_'))
    .map(([key, value]) => [key, text(value)] as const);
  return Object.fromEntries(
    entries.filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && entry[1].length <= MAX_HEAD_VALUE_LENGTH,
    ),
  );
}

/** An outline's own entries come before its children's. */
function collectEntries(
  parent: unknown,
  target: { baseUrl: string | undefined; into: OpmlEntry[] },
): void {
  for (const outline of list(child(parent, 'outline'))) {
    const feed = readOutline(outline);
    const include = readInclude(outline, target.baseUrl);
    if (feed) target.into.push({ kind: 'feed', outline: feed });
    if (include) target.into.push({ kind: 'include', url: include });
    collectEntries(outline, target);
  }
}

/**
 * OPML 2.0's `type="include"`, matched without regard to case. Its `url`, once
 * resolved against `baseUrl`, must be an http(s) URL on a plain host; anything else
 * is not an include.
 */
function readInclude(outline: unknown, baseUrl: string | undefined): string | undefined {
  if (attr(outline, 'type')?.trim().toLowerCase() !== 'include') return undefined;
  return httpUrl(attr(outline, 'url')?.trim(), baseUrl);
}

/**
 * Clients match on `xmlUrl` and paste it into `data-feedUrl="..."`, so it is never
 * rewritten: an outline whose `xmlUrl` isn't an http(s) URL free of quotes,
 * brackets, backticks and whitespace, within MAX_URL_LENGTH, is dropped instead.
 */
const SERVABLE_FEED_URL = /^https?:\/\/[^"'<>`\s]+$/i;

function readOutline(outline: unknown): OpmlOutline | undefined {
  const xmlUrl = attr(outline, 'xmlUrl');
  if (!isServableFeedUrl(xmlUrl)) return undefined;
  const title = htmlSafeText(outlineTitle(outline), MAX_TITLE_LENGTH) ?? escapeHtml(xmlUrl);
  const parsed: OpmlOutline = { xmlUrl, title };
  const htmlUrl = httpUrl(attr(outline, 'htmlUrl'), undefined);
  const description = htmlSafeText(attr(outline, 'description'), MAX_DESCRIPTION_LENGTH);
  if (htmlUrl !== undefined) parsed.htmlUrl = htmlUrl;
  if (description !== undefined) parsed.description = description;
  return parsed;
}

function isServableFeedUrl(xmlUrl: string | undefined): xmlUrl is string {
  if (xmlUrl === undefined || xmlUrl.length > MAX_URL_LENGTH) return false;
  return SERVABLE_FEED_URL.test(xmlUrl) && URL.canParse(xmlUrl);
}

function outlineTitle(outline: unknown): string | undefined {
  const candidates = [attr(outline, 'title'), attr(outline, 'text')];
  return candidates.map((value) => value?.trim()).find((value) => value);
}
