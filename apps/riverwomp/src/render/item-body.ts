import { decodedLink } from '../parse/decoded-url.ts';
import { escapeHtml, htmlSafeText, storedMarkup } from '../parse/html.ts';
import { sanitizeHtml } from '../parse/sanitize.ts';
import type { ParsedItem } from '../types.ts';
import { boldFirstSentence } from './bold.ts';
import { markdownHtml } from './markdown.ts';
import { outlineBody } from './outline.ts';

/**
 * Names how bodies are built. Raise it with any change to what `renderItem` returns:
 * the store then builds every stored body again, once, when it next opens. That takes
 * one render of every stored item before River answers a request, so its time grows
 * with the source fields and descriptions stored: the 3,300 items of three real
 * lists take 0.2 s on a laptop.
 */
export const RENDER_VERSION = 3;

/**
 * Characters of body River stores as markup. A longer one is stored as text, so one
 * item cannot fill a river's response, or River's memory while it is sent.
 */
export const MAX_BODY_LENGTH = 128 * 1024;
/** Characters of a description a text body is made from. */
const MAX_TEXT_LENGTH = 64 * 1024;

/** What a body is built from, as the parser stores it: safe text and sanitized markup. */
export type BodySource = Pick<
  ParsedItem,
  'guid' | 'title' | 'link' | 'description' | 'markdowntext' | 'outline'
>;

/** What River makes of an item when it stores it. */
export interface Rendered {
  /** The markup `<river-river>` shows, in riverviewer.js's frames and class names. */
  body: string;
  /**
   * The feed's description. For an item with none, what its source field renders, as
   * the sanitizer keeps a description: FeedLand's clients are sent the description
   * and never the field.
   */
  description: string | undefined;
}

/**
 * An item's body and description. An outline is shown before markdown, and markdown
 * before the description. The one source field shown is rendered once, for both. The
 * work grows in step with the item's size, which the parser's limits bound.
 */
export function renderItem(item: BodySource): Rendered {
  const outline = item.outline === undefined ? undefined : outlineBody(item.outline, item.link);
  const markdown =
    outline === undefined && item.markdowntext !== undefined
      ? markdownHtml(item.markdowntext, item.link)
      : undefined;
  const description = item.description ?? describedBy(outline ?? markdown, item.link);
  const described = { ...item, description };
  const body = outline ?? framed(described, markdown);
  return {
    description,
    body: body.length > MAX_BODY_LENGTH ? textBody(described) : body,
  };
}

/** The sanitizer drops the classes that only River's page styles. */
function describedBy(html: string | undefined, link?: string): string | undefined {
  if (html === undefined) return undefined;
  const description = storedMarkup(sanitizeHtml(html, link).trim());
  return description === '' ? undefined : description;
}

function framed(item: BodySource, markdown: string | undefined): string {
  const content = (shape: (html: string) => string): string =>
    markdown === undefined
      ? shape(item.description ?? '')
      : `<div class="divMarkdownGeneratedText">${shape(markdown)}</div>`;
  if (item.title === undefined)
    return `<div class="divSingularItem">${content(boldFirstSentence)}${domainLink(item)}</div>`;
  const text = `<div class="divTitledItemBody">${content((html) => html)}</div>`;
  return `<div class="divTitledItem">${titleHtml(item)}${text}</div>`;
}

function titleHtml({ title = '', link }: BodySource): string {
  const linked =
    link === undefined ? title : `<a href="${escapeHtml(link)}" target="_blank">${title}</a>`;
  return `<div class="divTitle">${linked}</div>`;
}

/** A titleless post ends with its site's name, linked, unless its link is its guid. */
function domainLink({ link, guid }: BodySource): string {
  if (link === undefined || link === decodedLink(guid) || !URL.canParse(link)) return '';
  const domain = new URL(link).hostname.replace(/^www\./, '');
  return ` <a class="aLink" href="${escapeHtml(link)}">${escapeHtml(domain)}</a>`;
}

/** The item's title and text, in the titled or titleless frame. */
function textBody({ title, description = '' }: BodySource): string {
  const text = htmlSafeText(description.slice(0, MAX_TEXT_LENGTH)) ?? '';
  if (title === undefined) return `<div class="divSingularItem">${text}</div>`;
  return `<div class="divTitledItem"><div class="divTitle">${title}</div><div class="divTitledItemBody">${text}</div></div>`;
}
