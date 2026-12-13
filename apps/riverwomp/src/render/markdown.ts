import MarkdownIt from 'markdown-it';

import { textToHtml } from '../parse/html.ts';
import { sanitizeHtml } from '../parse/sanitize.ts';

/**
 * Raw HTML is kept, because micro.blog feeds write their pictures as `<img>` tags in
 * their markdown, and the sanitizer below decides what of it stays. Past `maxNesting`
 * levels the parser stops nesting, which holds its recursion and its rescans to a
 * fixed depth, well inside the sanitizer's MAX_NESTING_DEPTH. No real post nests a
 * tenth as deep. Tables are off: a short row is filled out to the header's width, so
 * a few lines of markdown would make hundreds of thousands of cells.
 */
const markdown = new MarkdownIt({ html: true, maxNesting: 100 }).disable('table');

/**
 * Characters of link and picture attributes a render may write for each character of
 * markdown, and a start for a short post that uses one reference a few times.
 */
const ATTRIBUTES_PER_CHARACTER = 2;
const ATTRIBUTES_ALLOWANCE = 1024;

type Token = ReturnType<typeof markdown.parse>[number];

/** Characters of attribute values in the markup these tokens render. */
function attributeLength(tokens: Token[]): number {
  let length = 0;
  for (const token of tokens) {
    for (const [, value] of token.attrs ?? []) length += String(value).length;
    if (token.children) length += attributeLength(token.children);
  }
  return length;
}

/**
 * Markdown as sanitized HTML, its relative URLs resolved against `link`. The parser
 * reads at most MAX_SOURCE_FIELD_LENGTH characters, in time that grows in step with
 * them, so a render needs no timer.
 *
 * Its output grows in step with them too, but for one thing: a link reference is
 * defined once and can be used thousands of times, each use writing the whole URL and
 * title again. Markdown whose links and pictures would write more than
 * ATTRIBUTES_PER_CHARACTER times its own length is shown as the text the feed wrote.
 */
export function markdownHtml(text: string, link?: string): string {
  const env = {};
  const tokens = markdown.parse(text, env);
  const allowed = ATTRIBUTES_PER_CHARACTER * text.length + ATTRIBUTES_ALLOWANCE;
  if (attributeLength(tokens) > allowed) return textToHtml(text) ?? '';
  return sanitizeHtml(markdown.renderer.render(tokens, markdown.options, env), link);
}
