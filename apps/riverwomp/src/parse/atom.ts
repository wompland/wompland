import { atomEnclosure, mediaImage } from './enclosure.ts';
import { decodeXml, textToHtml } from './html.ts';
import { findRel, pushLinks } from './links.ts';
import type { RawFeed, RawItem } from './normalize.ts';
import { attr, child, childText, list, text } from './xml.ts';

/** Kept as raw markup by the XML parser, so `type="xhtml"` text constructs survive intact. */
export const ATOM_CONTENT_NODES = [
  '*.entry.content',
  '*.entry.summary',
  '*.entry.title',
  'feed.title',
];

/** Atom 1.0: `<feed>` with `<entry>` children. */
export function readAtom(feed: unknown): RawFeed {
  const links = list(child(feed, 'link'));
  const feedAuthors = authorsOf(feed);
  return {
    title: titleHtml(child(feed, 'title')),
    link: findRel(links, 'alternate'),
    description: childText(feed, 'subtitle'),
    date: childText(feed, 'updated'),
    ...pushLinks(links),
    items: list(child(feed, 'entry')).map((entry) => readEntry(entry, feedAuthors)),
  };
}

function readEntry(entry: unknown, feedAuthors: string[]): RawItem {
  const links = list(child(entry, 'link'));
  const texts = [contentHtml(child(entry, 'content')), contentHtml(child(entry, 'summary'))];
  const authors = [authorsOf(entry), authorsOf(child(entry, 'source')), feedAuthors];
  return {
    id: childText(entry, 'id'),
    title: titleHtml(child(entry, 'title')),
    link: findRel(links, 'alternate'),
    html: texts[0] ?? texts[1],
    texts,
    date: childText(entry, 'published') ?? childText(entry, 'updated'),
    authors: authors.find((names) => names.length > 0) ?? [],
    enclosure: atomEnclosure(links) ?? mediaImage(entry),
  };
}

function authorsOf(node: unknown): string[] {
  return list(child(node, 'author'))
    .map((author) => childText(author, 'name') ?? childText(author, 'email'))
    .filter((author) => author !== undefined);
}

/** Content or a summary: a line break in `type="text"` becomes `<br>`. */
const contentHtml = (node: unknown): string | undefined => textConstruct(node, textToHtml);

/**
 * A title. In `type="text"`, `<` stays text but entity references are decoded,
 * because feeds often encode titles twice (`&amp;ldquo;`). A line break stays
 * whitespace, so it reads as a space.
 */
const titleHtml = (node: unknown): string | undefined =>
  textConstruct(node, (text) => text.replace(/</g, '&lt;'));

/** An Atom text construct as HTML, by its `type`: xhtml is markup, html is escaped markup, text is text. */
function textConstruct(
  node: unknown,
  textAsHtml: (text: string) => string | undefined,
): string | undefined {
  const raw = text(node);
  if (raw === undefined) return undefined;
  const type = attr(node, 'type') ?? 'text';
  if (type === 'xhtml') return raw;
  const decoded = decodeXml(raw);
  return type.includes('html') ? decoded : textAsHtml(decoded);
}
