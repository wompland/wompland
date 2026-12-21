import type { OpmlEntry, OpmlOutline, ParsedOpml } from '../types.ts';
import { attr, child, list, parseXml, rootElement, text } from './xml.ts';
import { escapeHtml, htmlSafeText } from './html.ts';
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_HEAD_VALUE_LENGTH,
  MAX_TITLE_LENGTH,
  withoutNul,
} from './limits.ts';
import { httpUrl, isServableFeedUrl } from './links.ts';

/**
 * Parses an OPML 2.0 (or 1.0) document. Throws when the text isn't OPML.
 * Feed outlines (with an `xmlUrl`) and include outlines are read from any depth, in
 * document order. `title` falls back to `text`, then to the `xmlUrl`. `xmlUrl` is
 * never normalized: clients match on it. An include's `url` is resolved against
 * `baseUrl`, the URL the document was read from. Every field is held to its limit in
 * `limits.ts`, and no text holds U+0000.
 */
export function parseOpml(xml: string, baseUrl?: string): ParsedOpml {
  const [name, opml] = rootElement(parseXml(withoutNul(xml), { numericReferences: true }));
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
 * The document an outline includes. OPML 2.0 has two ways to say so: `type="include"`,
 * and a `type="link"` whose address ends in `.opml`. Any other link is a web page. The
 * type is matched without regard to case. The `url`, once resolved against `baseUrl`,
 * must be an http(s) URL on a plain host; anything else is not an include.
 */
function readInclude(outline: unknown, baseUrl: string | undefined): string | undefined {
  const type = attr(outline, 'type')?.trim().toLowerCase();
  if (type !== 'include' && type !== 'link') return undefined;
  const url = httpUrl(attr(outline, 'url')?.trim(), baseUrl);
  return type === 'include' || namesOpmlFile(url) ? url : undefined;
}

function namesOpmlFile(url: string | undefined): boolean {
  return url !== undefined && /\.opml$/i.test(new URL(url).pathname);
}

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

function outlineTitle(outline: unknown): string | undefined {
  const candidates = [attr(outline, 'title'), attr(outline, 'text')];
  return candidates.map((value) => value?.trim()).find((value) => value);
}
