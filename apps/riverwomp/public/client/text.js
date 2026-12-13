// @ts-check
/** Turning untrusted feed strings into plain text and safe link targets. */

const ELLIPSIS = '...';
const MAX_PREVIEW_CHARS = 100;

/**
 * @param {string} text
 * @param {number} max
 */
export function truncate(text, max) {
  return text.length > max ? text.slice(0, max) + ELLIPSIS : text;
}

/**
 * Cuts at the last space before `max`, so a preview never ends mid-word.
 *
 * @param {string} text
 * @param {number} max
 */
function truncateAtWord(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd() + ELLIPSIS;
}

/**
 * Named references River's server writes (it escapes `& < > "`) and the
 * typographic ones feeds use most. Any other name stays as written.
 */
const NAMED_REFERENCES = new Map(
  Object.entries({
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    AMP: '&',
    LT: '<',
    GT: '>',
    QUOT: '"',
    apos: "'",
    nbsp: '\u00a0',
    lsquo: '\u2018',
    rsquo: '\u2019',
    ldquo: '\u201c',
    rdquo: '\u201d',
    hellip: '\u2026',
    ndash: '\u2013',
    mdash: '\u2014',
    bull: '\u2022',
    middot: '\u00b7',
    laquo: '\u00ab',
    raquo: '\u00bb',
    copy: '\u00a9',
    reg: '\u00ae',
    trade: '\u2122',
    deg: '\u00b0',
    times: '\u00d7',
    euro: '\u20ac',
    pound: '\u00a3',
  }),
);
/** A tag, comment or declaration, or one cut off by the end of the string. */
const TAG = /<[a-z!/?][^>]*(?:>|$)/gi;
const REFERENCE = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;
const MAX_CODE_POINT = 0x10ffff;
const isSurrogate = (/** @type {number} */ code) => code >= 0xd800 && code <= 0xdfff;

/**
 * @param {string} reference
 * @param {string} body  what lies between `&` and `;`
 */
function decodeReference(reference, body) {
  if (!body.startsWith('#')) return NAMED_REFERENCES.get(body) ?? reference;
  const hex = body[1] === 'x' || body[1] === 'X';
  const code = hex ? parseInt(body.slice(2), 16) : Number(body.slice(1));
  const valid = code > 0 && code <= MAX_CODE_POINT && !isSurrogate(code);
  return valid ? String.fromCodePoint(code) : '\ufffd';
}

/**
 * The text of an HTML fragment: tags dropped, character references decoded. No
 * HTML parser is used, because a page that requires Trusted Types makes
 * DOMParser refuse a plain string. The stripping is rough on purpose. The result
 * only ever goes into `textContent` or an attribute value, so anything it misses
 * shows as text and never runs.
 *
 * @param {string} html
 */
export function plainText(html) {
  return html.replace(TAG, '').replace(REFERENCE, decodeReference).replace(/\s+/g, ' ').trim();
}

/**
 * An item's title, or else the start of its description, ending in punctuation.
 *
 * @param {{ title?: string, description?: string }} item
 */
export function previewText(item) {
  const text =
    plainText(item.title ?? '') ||
    truncateAtWord(plainText(item.description ?? ''), MAX_PREVIEW_CHARS);
  return text === '' || /[^\p{L}\p{N}\s]$/u.test(text) ? text : `${text}.`;
}

/**
 * The URL when it is an absolute http(s) URL, else null. Keeps `javascript:` and
 * `data:` out of every href.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function safeHref(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}
