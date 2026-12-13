import sanitize from 'sanitize-html';

import { MAX_HTML_LENGTH } from './limits.ts';

export const ALLOWED_TAGS = [
  ...['p', 'br', 'hr', 'a', 'img', 'figure', 'figcaption', 'span', 'div', 'sup', 'sub'],
  ...['ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'em', 'strong', 'b', 'i', 'u', 's'],
  ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
  ...['table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption'],
  ...['video', 'audio', 'source'],
];
const MEDIA_ATTRS = ['src', 'width', 'height', 'controls'];
export const ALLOWED_ATTRIBUTES: Record<string, string[]> = {
  '*': ['title'],
  a: ['href'],
  img: ['src', 'alt', 'width', 'height'],
  video: MEDIA_ATTRS,
  audio: MEDIA_ATTRS,
  source: ['src', 'type'],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan'],
};
const URL_ATTRS = ['href', 'src'];

/**
 * Resolving a relative URL copies the base URL into it, so markup of short relative
 * links against a long base grows many times over. Resolving may add as many
 * characters as the markup has, plus this many for a short post. Relative URLs past
 * that are left out.
 */
export const RESOLVE_ALLOWANCE = 64 * 1024;

/**
 * The HTML parser's cost grows with nesting depth times tag count, so a thousand
 * tags are cheap side by side and expensive inside one another. Markup is cut
 * before the tag that would nest deeper than this. Real posts stay far below it.
 */
export const MAX_NESTING_DEPTH = 256;

/**
 * Where the parser can open an element: at a start tag, or at a stray `</p>` or
 * `</br>`, which it reads as `<p></p>` and `<br>`.
 */
const TAG_START = /<(?:[a-z]|\/p|\/br)/gi;

class NestedTooDeep extends Error {}

/**
 * `sanitize-html` over at most {@link MAX_HTML_LENGTH} characters, nested at most
 * {@link MAX_NESTING_DEPTH} deep. Depth is counted from the parser's own open and
 * close events, so it is the depth the parser pays for, whatever the markup. Each
 * run gets fresh options for the markup it sanitizes.
 */
export function sanitizeBounded(
  html: string,
  options: (html: string) => sanitize.IOptions,
): string {
  return sanitizeShallow(html.slice(0, MAX_HTML_LENGTH).toWellFormed(), options);
}

/**
 * Sanitizes `html`, and when it nests too deep sanitizes it again, cut at or before
 * the tag that did: see tagStart. Markup that nests too deep is hostile, so it pays
 * for the second run.
 */
function sanitizeShallow(html: string, options: (html: string) => sanitize.IOptions): string {
  let opened = 0;
  let depth = 0;
  const onOpenTag = (): void => {
    opened += 1;
    depth += 1;
    if (depth > MAX_NESTING_DEPTH) throw new NestedTooDeep();
  };
  const onCloseTag = (): void => {
    depth -= 1;
  };
  try {
    return sanitize(html, { ...options(html), onOpenTag, onCloseTag });
  } catch (error) {
    if (!(error instanceof NestedTooDeep)) throw error;
    return sanitizeShallow(html.slice(0, tagStart(html, opened)), options);
  }
}

/**
 * The index of the `nth` place a tag can start. The parser opened its `nth` element
 * at or after it, so the markup before it nests no deeper than the limit. A place the
 * parser did not open an element at, such as `<p` in a comment, still counts, so the
 * cut can come earlier than the tag that nested too deep and drop markup that was
 * allowed. That costs only content: the cut never comes later.
 */
function tagStart(html: string, nth: number): number {
  let seen = 0;
  for (const tag of html.matchAll(TAG_START)) {
    seen += 1;
    if (seen === nth) return tag.index;
  }
  return 0;
}

/**
 * Removes anything that can run script from feed HTML: script/style/iframe/object/
 * embed/form elements, event-handler attributes, and javascript:/data: URLs (data:
 * images excepted). Keeps ordinary markup and images, and resolves relative
 * href/src against `baseUrl` within {@link RESOLVE_ALLOWANCE}.
 */
export function sanitizeHtml(html: string, baseUrl?: string): string {
  return sanitizeBounded(html, (bounded) => {
    const resolve = resolver(baseUrl, bounded.length + RESOLVE_ALLOWANCE);
    return {
      allowedTags: ALLOWED_TAGS,
      allowedAttributes: ALLOWED_ATTRIBUTES,
      allowedSchemes: ['http', 'https', 'mailto'],
      allowedSchemesByTag: { img: ['http', 'https', 'data'] },
      transformTags: {
        '*': (tagName, attribs) => ({
          tagName,
          attribs: rewriteUrls(tagName, attribs, resolve),
        }),
      },
    };
  });
}

/** A URL as kept: resolved, as written, or undefined when resolving is over its allowance. */
type Resolve = (url: string) => string | undefined;

function resolver(baseUrl: string | undefined, allowance: number): Resolve {
  let left = allowance;
  return (url) => {
    if (baseUrl === undefined || URL.canParse(url) || !URL.canParse(url, baseUrl)) return url;
    const resolved = new URL(url, baseUrl).href;
    left -= resolved.length - url.length;
    return left < 0 ? undefined : resolved;
  };
}

function rewriteUrls(
  tagName: string,
  attribs: sanitize.Attributes,
  resolve: Resolve,
): sanitize.Attributes {
  const rewritten = { ...attribs };
  const kept = Object.hasOwn(ALLOWED_ATTRIBUTES, tagName) ? ALLOWED_ATTRIBUTES[tagName]! : [];
  for (const name of URL_ATTRS.filter((key) => key in rewritten && kept.includes(key))) {
    const url = rewriteUrl(tagName, String(rewritten[name]), resolve);
    if (url === undefined) delete rewritten[name];
    else rewritten[name] = url;
  }
  return rewritten;
}

function rewriteUrl(tagName: string, url: string, resolve: Resolve): string | undefined {
  const trimmed = url.trim();
  if (/^data:/i.test(trimmed))
    return tagName === 'img' && /^data:image\//i.test(trimmed) ? trimmed : undefined;
  return resolve(trimmed);
}
