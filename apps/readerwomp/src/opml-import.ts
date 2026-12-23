import type { Url } from '@wompland/domain';
import { XMLParser } from 'fast-xml-parser';

import { webAddress } from './web-address.ts';

/** A feed as an OPML file names it. */
export interface ImportedFeed {
  url: Url;
  title: string | undefined;
  /** The innermost folder it is in, because a list has one level of them. */
  folder: string | undefined;
}

export class NotOpmlError extends Error {}

type Element = Record<string, unknown>;

/** An OPML file needs no entities of its own, and those can expand without end. One is the least. */
const OWN_ENTITIES = { enabled: true, appliesTo: 'external', maxTotalExpansions: 1 } as const;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: false,
  htmlEntities: true,
  processEntities: OWN_ENTITIES,
  isArray: (name) => name === 'outline',
});

/** The feeds of an OPML file, each address once. Fails with a `NotOpmlError` for anything else. */
export function feedsInOpml(text: string): ImportedFeed[] {
  const body = childOf(childOf(parsed(text), 'opml'), 'body');
  if (body === undefined) throw new NotOpmlError('This is not an OPML file.');
  const feeds = feedsIn(body, undefined);
  return [...new Map(feeds.map((feed) => [feed.url, feed])).values()];
}

function parsed(text: string): unknown {
  try {
    return parser.parse(text);
  } catch (error) {
    throw new NotOpmlError('This is not an OPML file.', { cause: error });
  }
}

function feedsIn(parent: Element, folder: string | undefined): ImportedFeed[] {
  const { outline } = parent;
  if (!Array.isArray(outline)) return [];
  return outline.filter(isElement).flatMap((one) => {
    const title = textOf(one.title) ?? textOf(one.text);
    const url = webAddress.safeParse(one.xmlUrl).data;
    if (url !== undefined) return [{ url, title, folder }];
    return feedsIn(one, title ?? folder);
  });
}

function childOf(parent: unknown, name: string): Element | undefined {
  const child = isElement(parent) ? parent[name] : undefined;
  return isElement(child) ? child : undefined;
}

function textOf(value: unknown): string | undefined {
  return (typeof value === 'string' && value.trim()) || undefined;
}

function isElement(value: unknown): value is Element {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
