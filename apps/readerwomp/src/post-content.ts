import sanitize from 'sanitize-html';

/**
 * What a post may contain. RiverWomp cleans posts too. This list is ReaderWomp's own, so that a
 * fault there cannot put a form, a frame or a style on a page where someone is signed in.
 */
const TAGS = [
  ...['p', 'br', 'hr', 'a', 'img', 'figure', 'figcaption', 'span', 'div', 'sup', 'sub'],
  ...['ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'em', 'strong', 'b', 'i', 'u', 's'],
  ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
  ...['table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption'],
  ...['video', 'audio', 'source'],
];

/** The page has headings of its own down to a post's title, which is an `h3`. */
const HEADINGS = { h1: 'h4', h2: 'h4', h3: 'h4', h4: 'h5', h5: 'h6', h6: 'h6' };

const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' };

const MARKUP: sanitize.IOptions = {
  allowedTags: TAGS,
  allowedAttributes: {
    '*': ['title'],
    a: ['href', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height', 'loading', 'referrerpolicy'],
    video: ['src', 'width', 'height', 'controls', 'preload'],
    audio: ['src', 'controls', 'preload'],
    source: ['src', 'type'],
    td: ['colspan', 'rowspan'],
    th: ['colspan', 'rowspan'],
    pre: ['tabindex'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  transformTags: {
    ...Object.fromEntries(
      Object.entries(HEADINGS).map(([from, to]) => [from, sanitize.simpleTransform(to, {})]),
    ),
    a: (tagName, { href, ...rest }) => ({
      tagName,
      attribs: { ...rest, ...(isAbsolute(href) && { href, ...NEW_TAB }) },
    }),
    img: (tagName, attribs) => ({
      tagName,
      // Without the text for it, a screen reader would read out the picture's address.
      attribs: { alt: '', ...withSource(attribs), loading: 'lazy', referrerpolicy: 'no-referrer' },
    }),
    video: withPlayer,
    audio: withPlayer,
    source: (tagName, attribs) => ({ tagName, attribs: withSource(attribs) }),
    // Someone without a mouse can scroll only what they can focus.
    pre: sanitize.simpleTransform('pre', { tabindex: '0' }),
  },
};

/** A post's markup as a page shows it. */
export function contentMarkup(html: string): string {
  return sanitize(html, MARKUP)
    .replaceAll(
      /<table\b[^>]*>/g,
      '<div class="table-scroll" tabindex="0" role="group" aria-label="Table">$&',
    )
    .replaceAll('</table>', '</table></div>');
}

/** Enough for one line on a wide screen. */
const TEXT_LENGTH = 200;
/** Pictures and links at the start of a post can take many characters and give no text. */
const MARKUP_LENGTH = 4_000;

/** How a post's text starts, for one without a title. Empty when it has only pictures. */
export function startOfText(html: string): string {
  // The space keeps the words of two paragraphs apart.
  const spaced = html.slice(0, MARKUP_LENGTH).replaceAll('<', ' <');
  const text = decoded(sanitize(spaced, { allowedTags: [], allowedAttributes: {} }))
    .replaceAll(/\s+/g, ' ')
    .trim();
  return text.length <= TEXT_LENGTH ? text : `${text.slice(0, TEXT_LENGTH).toWellFormed()}…`;
}

function withPlayer(tagName: string, attribs: sanitize.Attributes): sanitize.Tag {
  return { tagName, attribs: { ...withSource(attribs), controls: '', preload: 'none' } };
}

/**
 * RiverWomp has made addresses absolute where it could. One that is still relative would name
 * something at ReaderWomp.
 */
function withSource({ src, ...rest }: sanitize.Attributes): sanitize.Attributes {
  return isAbsolute(src) ? { ...rest, src } : rest;
}

const isAbsolute = (address: string | undefined): address is string =>
  address !== undefined && URL.canParse(address);

const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&amp;': '&' };

/** Undoes what the sanitizer escapes in text. The page escapes it again. */
const decoded = (text: string) =>
  text.replaceAll(/&(?:lt|gt|quot|amp);/g, (entity) => ENTITIES[entity]!);
