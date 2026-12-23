import { createHash } from 'node:crypto';

import type { CloudEndpoint, Enclosure, OutlineNode, ParsedFeed, ParsedItem } from '../types.ts';
import { withoutNullish } from '../records.ts';
import { authorLine } from './author.ts';
import { parseDate } from './dates.ts';
import type { FeedSource } from './feed.ts';
import { htmlSafeText, storedMarkup } from './html.ts';
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_GUID_LENGTH,
  MAX_ITEMS_PER_FEED,
  MAX_MIME_TYPE_LENGTH,
  MAX_SOURCE_FIELD_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_URL_LENGTH,
} from './limits.ts';
import { httpUrl, parseLinkHeader, pushUrl } from './links.ts';
import { sanitizeHtml } from './sanitize.ts';

/** A type and subtype, as in `image/png`, or `image/*` for an unknown image. */
const MIME_TYPE = /^[a-z0-9][a-z0-9!#$^_.+-]*\/(?:\*|[a-z0-9][a-z0-9!#$^_.+-]*)$/i;

/** An item as one format's reader found it: raw strings, nothing resolved or cleaned. */
export interface RawItem {
  id?: string;
  /** As HTML: each reader turns its format's title into markup. */
  title?: string;
  link?: string;
  /** The text that River's own pages show. */
  html?: string;
  /** Every text of the item, `html` among them, with the one meant to be the fullest first. */
  texts?: (string | undefined)[];
  date?: string;
  /** Who the item says wrote it, or else the feed. */
  authors?: string[];
  enclosure?: Enclosure;
  /** See {@link ParsedItem.undecoded}. */
  undecoded?: Pick<RawItem, 'link' | 'enclosure'>;
  /** `<source:markdown>` and `<source:outline>` as the feed wrote them. */
  markdown?: string;
  outline?: OutlineNode;
}

export interface RawFeed {
  /** As HTML, like {@link RawItem.title}. */
  title?: string;
  link?: string;
  description?: string;
  date?: string;
  cloud?: CloudEndpoint;
  hub?: string;
  self?: string;
  items: RawItem[];
}

/**
 * Turns any format's raw feed into the stored shape: URLs resolved, HTML sanitized,
 * dates ISO, every field within its limit in `limits.ts`. Source fields stay
 * as the feed wrote them, for `src/render/`.
 */
export function normalizeFeed(raw: RawFeed, source: FeedSource): ParsedFeed {
  const base = source.baseUrl;
  const header = parseLinkHeader(source.linkHeader);
  return withoutNullish({
    title: htmlSafeText(raw.title, MAX_TITLE_LENGTH),
    link: httpUrl(raw.link, base),
    description: htmlSafeText(raw.description, MAX_DESCRIPTION_LENGTH),
    pubDate: parseDate(raw.date),
    cloud: raw.cloud && raw.cloud.url.length <= MAX_URL_LENGTH ? raw.cloud : undefined,
    hub: pushUrl(raw.hub ?? header.hub, base),
    self: pushUrl(raw.self ?? header.self, base),
    items: firstPer(
      newestItems(firstPer(raw.items, (item) => item.id ?? item.link)).map((item) =>
        normalizeItem(item, base),
      ),
      (item) => item.guid,
    ),
  });
}

/**
 * The first item for each key, and every item without one. A repeated guid would
 * overwrite its twin on insert and read as changed on every poll. Raw items are
 * filtered before the cap so repeats cannot crowd out real items, and normalized
 * ones after it, because two raw links can resolve to one guid.
 */
function firstPer<T>(items: T[], key: (item: T) => string | undefined): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const itemKey = key(item);
    if (itemKey === undefined) return true;
    if (seen.has(itemKey)) return false;
    seen.add(itemKey);
    return true;
  });
}

/**
 * At most {@link MAX_ITEMS_PER_FEED} items, in document order: dated items from
 * the newest down, then undated items from the top of the document.
 */
function newestItems(items: RawItem[]): RawItem[] {
  if (items.length <= MAX_ITEMS_PER_FEED) return items;
  const dates = new Map(items.map((item) => [item, parseDate(item.date) ?? '']));
  const newestFirst = [...items].sort((a, b) =>
    String(dates.get(b)).localeCompare(String(dates.get(a))),
  );
  const kept = new Set(newestFirst.slice(0, MAX_ITEMS_PER_FEED));
  return items.filter((item) => kept.has(item));
}

/**
 * Nothing here renders a source field: the store does, once, and only for an item
 * that changed. So the guid of an item with no id, link or description is made from
 * the field as the feed wrote it.
 */
function normalizeItem(raw: RawItem, base: string): ParsedItem {
  const { link, enclosure } = normalizeUrls(raw, base);
  const undecoded = raw.undecoded && normalizeUrls(raw.undecoded, base);
  const id = raw.id ?? (undecoded ? undecoded.link : link);
  const title = htmlSafeText(raw.title, MAX_TITLE_LENGTH);
  const source = sourceFields(raw);
  const description = itemMarkup(raw.html, link ?? base);
  return withoutNullish({
    guid: boundedGuid(id) ?? contentHash(title, description ?? sourceText(source)),
    title,
    link,
    description,
    content: fullText(raw, description, link ?? base),
    pubDate: parseDate(raw.date),
    author: authorLine(raw.authors),
    enclosure,
    undecoded,
    ...source,
  });
}

function normalizeUrls(
  { link, enclosure }: Pick<RawItem, 'link' | 'enclosure'>,
  base: string,
): Pick<ParsedItem, 'link' | 'enclosure'> {
  return withoutNullish({
    link: httpUrl(link, base),
    enclosure: normalizeEnclosure(enclosure, base),
  });
}

/** A guid past MAX_GUID_LENGTH becomes a hash of the whole of it. */
function boundedGuid(guid: string | undefined): string | undefined {
  if (guid === undefined || guid.length <= MAX_GUID_LENGTH) return guid;
  return `sha256:${createHash('sha256').update(guid).digest('hex')}`;
}

interface Source {
  markdowntext: string | undefined;
  outline: OutlineNode | undefined;
}

const sourceText = ({ markdowntext, outline }: Source): string | undefined =>
  markdowntext ?? (outline && JSON.stringify(outline));

/** An item's source fields: each one that is within MAX_SOURCE_FIELD_LENGTH. */
function sourceFields(raw: RawItem): Source {
  const length = (field: string | OutlineNode): number =>
    typeof field === 'string' ? field.length : JSON.stringify(field).length;
  const within = <T extends string | OutlineNode>(field: T | undefined) =>
    field !== undefined && length(field) > MAX_SOURCE_FIELD_LENGTH ? undefined : field;
  const markdown = raw.markdown?.trim();
  return {
    markdowntext: markdown === '' ? undefined : within(markdown),
    outline: within(raw.outline),
  };
}

/** The first text that shows something, unless that is the description. */
function fullText(
  { html, texts = [] }: RawItem,
  description: string | undefined,
  base: string,
): string | undefined {
  for (const text of texts) {
    const markup = text === html ? description : itemMarkup(text, base);
    if (markup !== undefined && showsSomething(markup))
      return markup === description ? undefined : markup;
  }
  return undefined;
}

/** Whether sanitized markup has words, or a picture, video or sound. */
const showsSomething = (markup: string): boolean =>
  /<(?:img|video|audio)\b/.test(markup) || markup.replace(/<[^>]*>/g, '').trim() !== '';

/** Sanitized, then cut to what River stores. */
function itemMarkup(html: string | undefined, base: string): string | undefined {
  if (html === undefined) return undefined;
  const clean = storedMarkup(sanitizeHtml(html, base).trim());
  return clean === '' ? undefined : clean;
}

function normalizeEnclosure(enclosure: Enclosure | undefined, base: string): Enclosure | undefined {
  const url = httpUrl(enclosure?.url, base);
  if (url === undefined) return undefined;
  const type = enclosure?.type;
  const keptType =
    type !== undefined && type.length <= MAX_MIME_TYPE_LENGTH && MIME_TYPE.test(type)
      ? type
      : undefined;
  return withoutNullish({ url, type: keptType, length: enclosure?.length });
}

function contentHash(title: string | undefined, description: string | undefined): string {
  return createHash('sha256')
    .update(`${title ?? ''}\n${description ?? ''}`)
    .digest('hex');
}
