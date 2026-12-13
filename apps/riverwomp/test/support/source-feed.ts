import { defaultTreeAdapter, html, parseFragment } from 'parse5';
import type { DefaultTreeAdapterTypes } from 'parse5';

import { parseFeed } from '../../src/parse/feed.ts';
import { ALLOWED_ATTRIBUTES, ALLOWED_TAGS } from '../../src/parse/sanitize.ts';
import type { ParsedItem } from '../../src/types.ts';

const BASE = 'https://x.example/feed.xml';

/** Line breaks and tabs as references, which XML parsing does not fold into spaces. */
const xmlEscape = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;')
    .replace(/[\r\n\t]/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** The one item of an RSS feed whose `<item>` holds `itemXml` after a guid. */
export function parseItem(itemXml: string): ParsedItem {
  const feed = parseFeed(
    `<rss version="2.0" xmlns:source="http://source.scripting.com/"><channel><title>t</title><item><guid>1</guid><description>The description.</description>${itemXml}</item></channel></rss>`,
    { contentType: 'application/rss+xml', baseUrl: BASE },
  );
  return feed.items[0]!;
}

export const markdownXml = (markdown: string): string =>
  `<source:markdown>${xmlEscape(markdown)}</source:markdown>`;

const attrs = (attributes: Record<string, string>): string =>
  Object.entries(attributes)
    .map(([name, value]) => ` ${name}="${xmlEscape(value)}"`)
    .join('');

/** A `<source:outline>` element. */
export const node = (attributes: Record<string, string>, children = ''): string =>
  `<source:outline${attrs(attributes)}>${children}</source:outline>`;

type Node = DefaultTreeAdapterTypes.ChildNode;

const SAFE_SCHEMES = new Set(['http:', 'https:', 'mailto:']);
const URL_ATTRIBUTES = new Set(['href', 'src', 'action', 'formaction', 'xlink:href']);
const ACTIVE_ELEMENTS = new Set(['script', 'iframe', 'object', 'embed', 'style', 'base']);

/**
 * Everything in a body that could run script once a browser parses it: an active
 * element, an event-handler attribute, a `srcdoc`, or a URL attribute whose scheme is
 * not http(s) or mailto. A denylist on purpose: it is the tests' own statement of what
 * an attack is, separate from the sanitizer's allowlist, and it reads the markup as a
 * browser parses it. Each finding reads `tag attribute=value`.
 */
export const scriptVectors = (markup: string): string[] => elements(markup).flatMap(elementVectors);

/** Every element of the markup, as a browser parses it inside a `<div>`. */
function elements(markup: string): DefaultTreeAdapterTypes.Element[] {
  const context = defaultTreeAdapter.createElement('div', html.NS.HTML, []);
  const pending: Node[] = [...parseFragment(context, markup, {}).childNodes];
  const found: DefaultTreeAdapterTypes.Element[] = [];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (!('tagName' in at)) continue;
    found.push(at);
    for (const child of at.childNodes) pending.push(child);
  }
  return found;
}

/** The classes River's renderer writes, which are riverviewer.js's and oldschoolrender.js's. */
const BODY_CLASS = new RegExp(
  '^(?:divSingularItem|divTitledItem|divTitle|divTitledItemBody|divMarkdownGeneratedText|' +
    'divMarkdownText|divInlineImage|spRenderedMarkdown|spTitleLink|spPermaLink|imgInline|' +
    'imgRightMargin|anchorRightMargin|aLink|' +
    'ulLevel\\d+(?: ul(?:Numbered|Bulleted|Code)Subs)?(?: ulCollapsed)?)$',
);

/**
 * Everything in a body, as a browser parses it, that is neither what the description
 * sanitizer allows nor one of the renderer's own classes or its `target="_blank"`.
 * Each finding reads `tag` or `tag attribute=value`.
 */
export function outsideAllowlist(markup: string): string[] {
  return elements(markup).flatMap((element) => {
    const { tagName, attrs, namespaceURI } = element;
    if (namespaceURI !== html.NS.HTML || !ALLOWED_TAGS.includes(tagName)) return [tagName];
    const allowed = [...(ALLOWED_ATTRIBUTES['*'] ?? []), ...(ALLOWED_ATTRIBUTES[tagName] ?? [])];
    return attrs
      .filter(({ name, value }) => {
        if (name === 'class') return !BODY_CLASS.test(value);
        if (name === 'target') return tagName !== 'a' || value !== '_blank';
        return !allowed.includes(name);
      })
      .map(({ name, value }) => `${tagName} ${name}=${value}`);
  });
}

function elementVectors(element: DefaultTreeAdapterTypes.Element): string[] {
  const { tagName, attrs } = element;
  return [
    ...(ACTIVE_ELEMENTS.has(tagName) ? [tagName] : []),
    ...attrs
      .filter(({ name, value }) => isScriptVector(name, value))
      .map(({ name, value }) => `${tagName} ${name}=${value}`),
  ];
}

function isScriptVector(name: string, value: string): boolean {
  if (name.startsWith('on') || name === 'srcdoc') return true;
  if (!URL_ATTRIBUTES.has(name)) return false;
  const base = 'https://river.invalid/';
  return URL.canParse(value, base) && !SAFE_SCHEMES.has(new URL(value, base).protocol);
}
