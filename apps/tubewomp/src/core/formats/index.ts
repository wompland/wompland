import type {
  AtomFeed,
  HtmlDocument,
  MarkdownDocument,
  OpmlSubscriptionList,
  Rss2Feed,
  Subscription,
  TextDocument,
  Url,
  XmlDocument,
} from '@wompland/domain';
import { z } from 'zod';
import { parseAtom, parseRss2, serializeAtom, serializeRss2 } from './feeds.ts';
import { parseOpml, serializeOpml } from './opml.ts';
import {
  atomFeedSchema,
  htmlDocumentSchema,
  markdownDocumentSchema,
  opmlSubscriptionListSchema,
  rss2FeedSchema,
  subscriptionSchema,
  textDocumentSchema,
  urlSchema,
  xmlDocumentSchema,
} from './schemas.ts';

export interface FormatValues {
  url: Url;
  html: HtmlDocument;
  markdown: MarkdownDocument;
  text: TextDocument;
  xml: XmlDocument;
  rss2: Rss2Feed;
  atom: AtomFeed;
  subscription: Subscription;
  opml: OpmlSubscriptionList;
}
export type FormatId = keyof FormatValues;

export interface FormatSpec<F extends FormatId> {
  label: string;
  /** A format that this one can stand in for, e.g. rss2 → xml. */
  parent?: FormatId;
  contentType: string;
  schema: z.ZodType<FormatValues[F], unknown>;
  serialize(value: FormatValues[F]): string;
  parse(body: string, url?: Url): FormatValues[F];
}

/** A value in flight. Stored as JSON in run results. */
export type Value = {
  [F in FormatId]:
    | { format: F; list: false; data: FormatValues[F] }
    | { format: F; list: true; data: FormatValues[F][] };
}[FormatId];

export const formats: { [F in FormatId]: FormatSpec<F> } = {
  url: {
    label: 'URL',
    contentType: 'text/plain; charset=utf-8',
    schema: urlSchema,
    serialize: (url) => url,
    parse: (body) => urlSchema.parse(body.trim()),
  },
  html: {
    label: 'HTML document',
    contentType: 'text/html; charset=utf-8',
    schema: htmlDocumentSchema,
    serialize: (document) => document.html,
    parse: (html, url) => htmlDocumentSchema.parse({ url, html }),
  },
  markdown: {
    label: 'Markdown document',
    contentType: 'text/markdown; charset=utf-8',
    schema: markdownDocumentSchema,
    serialize: (document) => document.markdown,
    parse: (markdown, url) => withUrl({ markdown }, url),
  },
  text: {
    label: 'Plain text',
    contentType: 'text/plain; charset=utf-8',
    schema: textDocumentSchema,
    serialize: (document) => document.text,
    parse: (text, url) => withUrl({ text }, url),
  },
  xml: {
    label: 'XML document',
    contentType: 'application/xml; charset=utf-8',
    schema: xmlDocumentSchema,
    serialize: (document) => document.xml,
    parse: (xml, url) => withUrl({ xml }, url),
  },
  rss2: {
    label: 'RSS 2.0 feed',
    parent: 'xml',
    contentType: 'application/rss+xml; charset=utf-8',
    schema: rss2FeedSchema,
    serialize: serializeRss2,
    parse: parseRss2,
  },
  atom: {
    label: 'Atom feed',
    parent: 'xml',
    contentType: 'application/atom+xml; charset=utf-8',
    schema: atomFeedSchema,
    serialize: serializeAtom,
    parse: parseAtom,
  },
  subscription: {
    label: 'Subscription',
    contentType: 'application/json; charset=utf-8',
    schema: subscriptionSchema,
    serialize: (subscription) => JSON.stringify(subscription),
    parse: (body) => subscriptionSchema.parse(JSON.parse(body)),
  },
  opml: {
    label: 'OPML subscription list',
    parent: 'xml',
    contentType: 'text/x-opml; charset=utf-8',
    schema: opmlSubscriptionListSchema,
    serialize: serializeOpml,
    parse: parseOpml,
  },
};

export const formatIds = Object.keys(formats) as FormatId[];

function withUrl<T extends object>(document: T, url: Url | undefined): T & { url?: Url } {
  return url === undefined ? document : { ...document, url };
}

/** True when `format` is `ancestor` or descends from it through `parent` links. */
export function isFormatOrDescendant(format: FormatId, ancestor: FormatId): boolean {
  const parent = formats[format].parent;
  if (format === ancestor) return true;
  return parent !== undefined && isFormatOrDescendant(parent, ancestor);
}

/**
 * Re-expresses one item of `from` as `to`, an ancestor format, by serializing
 * it and parsing the body as the ancestor. An rss2 feed becomes an xml document.
 */
export function convertItem(from: FormatId, to: FormatId, data: unknown): unknown {
  if (from === to) return data;
  const spec = formats[from] as FormatSpec<FormatId>;
  return formats[to].parse(spec.serialize(data as never));
}

const valueSchemas = formatIds.flatMap((format) => [
  z.object({ format: z.literal(format), list: z.literal(false), data: formats[format].schema }),
  z.object({
    format: z.literal(format),
    list: z.literal(true),
    data: z.array(formats[format].schema),
  }),
]);

export const valueSchema = z.union(valueSchemas) as unknown as z.ZodType<Value, unknown>;
