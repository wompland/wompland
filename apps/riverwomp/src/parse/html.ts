import { MAX_STORED_HTML_LENGTH } from './limits.ts';
import { sanitizeBounded } from './sanitize.ts';

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};
const UNESCAPES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
};
const XML_ENTITIES: Record<string, string> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
};

/** Tags stripped and entities decoded, whitespace collapsed. Undefined when empty. */
export function plainText(html: string | undefined): string | undefined {
  if (html === undefined) return undefined;
  const stripped = sanitizeBounded(html, () => ({
    allowedTags: [],
    allowedAttributes: {},
  }));
  const collapsed = unescapeHtml(stripped).replace(/\s+/g, ' ').trim();
  return collapsed === '' ? undefined : collapsed;
}

/**
 * Plain text that is safe to insert as HTML. Dave's clients concatenate titles into
 * markup, so a decoded `<script>` in a title would otherwise run on the page. Text
 * longer than `maxLength` characters is cut there and ends with an ellipsis.
 */
export function htmlSafeText(html: string | undefined, maxLength = Infinity): string | undefined {
  const text = plainText(html);
  return text === undefined ? undefined : escapeHtml(shortened(text, maxLength));
}

/** `text` cut to `maxLength` characters, and then ending with an ellipsis. */
export function shortened(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength).replace(/[\uD800-\uDBFF]$/, '');
  return `${cut.trimEnd()}…`;
}

export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"]/g, (ch) => ESCAPES[ch] ?? ch);

/** The plain text that `escapeHtml` made safe. */
export const unescapeHtml = (text: string): string =>
  text.replace(/&(?:amp|lt|gt|quot);/g, (entity) => UNESCAPES[entity] ?? entity);

/**
 * Sanitized markup as River stores it: at most MAX_STORED_HTML_LENGTH characters.
 * Longer markup is kept as its text, escaped, and cut before an entity or a character
 * the cut would split. What this returns, it returns unchanged.
 */
export function storedMarkup(markup: string): string {
  if (markup.length <= MAX_STORED_HTML_LENGTH) return markup;
  return escapeHtml(plainText(markup) ?? '')
    .slice(0, MAX_STORED_HTML_LENGTH)
    .replace(/&[a-z]*$|[\uD800-\uDBFF]$/, '');
}

/** Plain text as HTML: special characters escaped, line breaks as `<br>`. */
export function textToHtml(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  return escapeHtml(text).replace(/\r?\n/g, '<br>');
}

const CDATA_OPEN = '<![CDATA[';
const CDATA_CLOSE = ']]>';

/**
 * Decodes raw XML element content: CDATA sections unwrapped, character references
 * decoded outside them. One pass: a CDATA opener with no terminator ends the
 * search, because no later opener can have one either.
 */
export function decodeXml(raw: string): string {
  const decoded: string[] = [];
  let at = 0;
  for (let open = raw.indexOf(CDATA_OPEN); open !== -1; open = raw.indexOf(CDATA_OPEN, at)) {
    const close = raw.indexOf(CDATA_CLOSE, open + CDATA_OPEN.length);
    if (close === -1) break;
    decoded.push(decodeReferences(raw.slice(at, open)), raw.slice(open + CDATA_OPEN.length, close));
    at = close + CDATA_CLOSE.length;
  }
  decoded.push(decodeReferences(raw.slice(at)));
  return decoded.join('');
}

function decodeReferences(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (reference, entity: string) => decodeEntity(entity) ?? reference,
  );
}

const MARKUP_REFERENCES: Record<string, string> = { ...ESCAPES, "'": '&apos;' };
const CDATA_OR_REFERENCE = /<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|&(#x[0-9a-f]+|#\d+);/gi;

/** XML with the numeric references to `&`, `<`, `>` and quotes as named ones. CDATA has none. */
export function withNamedReferences(xml: string): string {
  return xml.replace(CDATA_OR_REFERENCE, (match, entity: string | undefined) => {
    const character = entity === undefined ? undefined : decodeEntity(entity);
    return (character !== undefined && MARKUP_REFERENCES[character]) || match;
  });
}

/** Only `&#38;` and its like decoded, once. */
export function decodeNumericReferences(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+);/gi,
    (reference, entity: string) => decodeEntity(entity) ?? reference,
  );
}

function decodeEntity(entity: string): string | undefined {
  if (!entity.startsWith('#'))
    return Object.hasOwn(XML_ENTITIES, entity) ? XML_ENTITIES[entity] : undefined;
  const hex = entity[1] === 'x' || entity[1] === 'X';
  const code = parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : undefined;
}
