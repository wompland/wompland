import type { OutboundFetch } from '@wompland/outbound';
import { Parser } from 'htmlparser2';

import { readHtml } from '../content/html-page.ts';
import { oneLine } from '../content/one-line.ts';
import { markdownSafe, type Mention, type WebmentionKind } from './webmention.ts';

type IsTarget = (address: string) => boolean;

/** Browsers stop at the same depth. The time that the parser needs grows with the square of it. */
const MAX_DEPTH = 512;
const MAX_NAME_LENGTH = 100;
const MAX_TITLE_LENGTH = 300;
const MAX_TEXT_LENGTH = 2000;
/** Of what is looked at to get that much text, because spaces between tags count too. */
const MAX_RAW_LENGTH = 20_000;
/** Of a whole page, where parts can be inside each other. */
const MAX_RAW_LENGTH_OF_PAGE = 5_000_000;
const MAX_BASE_LENGTH = 2000;

/** What microformats call each kind of answer. A bookmark is a mention with a name of its own. */
const KINDS: Record<string, WebmentionKind> = {
  'u-in-reply-to': 'reply',
  'u-like-of': 'like',
  'u-repost-of': 'repost',
  'u-bookmark-of': 'mention',
};
const BLOCKS = new Set(
  'address article aside blockquote dd div dl dt figure footer h1 h2 h3 h4 h5 h6 header li ol p pre section table tr ul'.split(
    ' ',
  ),
);
const SILENT = new Set(['script', 'style', 'template', 'noscript', 'textarea']);

/** Something with an `h-` class, such as a post or a person. */
interface Item {
  isEntry: boolean;
  hasLink: boolean;
  name: string;
  url: string;
  firstLink: string;
  content: string;
  summary: string;
  published: string;
  author: Mention['author'] | undefined;
  kind: WebmentionKind | undefined;
}

/** An element that is still open. */
interface Element {
  tag: string;
  item: Item | undefined;
  /** The classes that say what it is of the item around it, such as `p-name`. */
  properties: string[];
  address: string;
  dateTime: string;
  /** Which part of the text of the page is its first. */
  start: number;
}

/** What a page says about the target. Undefined when it is gone or has no link to it. */
export async function readSource(
  fetch: OutboundFetch,
  source: string,
  isTarget: IsTarget,
): Promise<Mention | undefined> {
  const page = await readHtml(fetch, source);
  return page.isThere ? mentionIn(page.html, page.address, isTarget) : undefined;
}

/** Reads the microformats of a page in one pass, because someone can send a page that is made to be slow. */
export function mentionIn(html: string, address: string, isTarget: IsTarget): Mention | undefined {
  const page = readPage(html, address, isTarget);
  if (!page.hasLink) return undefined;
  const entry =
    page.entries.find(({ kind }) => kind !== undefined) ??
    page.entries.find(({ hasLink }) => hasLink);
  const kind = entry?.kind ?? 'mention';
  const { name = '', url = '' } = entry?.author ?? {};
  return {
    kind,
    author: {
      name: cut(oneLine(name), MAX_NAME_LENGTH) || hostOf(address),
      url: webAddress(url),
    },
    text: textFor(kind, entry, page.title),
    published: entry?.published ?? '',
  };
}

function textFor(kind: WebmentionKind, entry: Item | undefined, title: string): string {
  if (kind === 'like' || kind === 'repost') return '';
  if (kind === 'reply') {
    return cut(entry?.content || entry?.summary || entry?.name || '', MAX_TEXT_LENGTH);
  }
  return cut(oneLine(entry?.name || title || entry?.content || ''), MAX_TITLE_LENGTH);
}

function readPage(html: string, address: string, isTarget: IsTarget) {
  const entries: Item[] = [];
  const open: Element[] = [];
  const items: Item[] = [];
  // In parts, because a look into one long text that still grows copies all of it.
  const texts: string[] = [];
  let base = address;
  let title = '';
  let hasLink = false;
  let silent = 0;
  let looked = 0;

  const follow = (link: string | undefined) =>
    link === undefined ? '' : (URL.parse(link.trim(), base)?.href ?? '');
  const textSince = (start: number) => {
    let raw = '';
    for (let part = start; part < texts.length && raw.length < MAX_RAW_LENGTH; part++) {
      raw += texts[part]?.slice(0, MAX_RAW_LENGTH - raw.length);
    }
    looked += raw.length;
    if (looked > MAX_RAW_LENGTH_OF_PAGE) throw new Error('The page has too much text to look at');
    return plain(raw);
  };

  new Parser({
    onopentag(tag, attributes) {
      if (open.length >= MAX_DEPTH) throw new Error('The page is nested too deeply');
      if (tag === 'base' && (attributes.href ?? '').length <= MAX_BASE_LENGTH) {
        base = follow(attributes.href) || base;
      }
      if (SILENT.has(tag)) silent++;
      if (BLOCKS.has(tag)) texts.push('\n\n');
      if (tag === 'br') texts.push('\n');
      const link = follow(attributes.href ?? attributes.src);
      const classes = (attributes.class ?? '').split(/\s+/);
      const item = classes.some((name) => /^h-[a-z]/.test(name))
        ? newItem(classes.includes('h-entry'))
        : undefined;
      if (item !== undefined) items.push(item);
      if (item?.isEntry) entries.push(item);
      const around = items.at(-1);
      if (tag === 'a' && around !== undefined) around.firstLink ||= link;
      if (link !== '' && isTarget(link)) {
        hasLink = true;
        for (const one of items) one.hasLink = true;
      }
      open.push({
        tag,
        item,
        properties: classes.filter((name) => /^(p|u|dt|e)-[a-z]/.test(name)),
        address: link,
        dateTime: attributes.datetime ?? '',
        start: texts.length,
      });
    },
    ontext(words) {
      if (silent === 0) texts.push(words.replace(/\s+/g, ' '));
    },
    onclosetag(tag) {
      const element = open.pop();
      if (element === undefined) return;
      if (SILENT.has(tag)) silent--;
      if (tag === 'title') title ||= textSince(element.start);
      if (element.item !== undefined) items.pop();
      const owner = items.at(-1);
      if (owner !== undefined && element.properties.length > 0) {
        describe(owner, element, textSince(element.start), isTarget);
      }
      if (BLOCKS.has(tag)) texts.push('\n\n');
    },
  }).end(html);
  return { entries, hasLink, title };
}

/** Takes what an element says about the item around it. What comes first counts. */
function describe(owner: Item, element: Element, text: string, isTarget: IsTarget): void {
  const { item, address, dateTime } = element;
  const url = item?.url || address || item?.firstLink || '';
  for (const property of element.properties) {
    const kind = KINDS[property];
    if (kind !== undefined && isTarget(url)) owner.kind ??= kind;
    else if (property === 'p-author') owner.author ??= { name: item?.name || text, url };
    else if (property === 'p-name') owner.name ||= text;
    else if (property === 'u-url') owner.url ||= url;
    else if (property === 'e-content') owner.content ||= text;
    else if (property === 'p-summary') owner.summary ||= text;
    else if (property === 'dt-published') owner.published ||= pastDate(dateTime || text);
  }
}

const newItem = (isEntry: boolean): Item => ({
  isEntry,
  hasLink: false,
  name: '',
  url: '',
  firstLink: '',
  content: '',
  summary: '',
  published: '',
  author: undefined,
  kind: undefined,
});

/** Lines without the spaces of the HTML, and at most one empty line between them. */
const plain = (text: string) =>
  text
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** By whole characters, because half of one is no text. */
function cut(text: string, length: number): string {
  if (text.length <= length) return text;
  return `${text.slice(0, length - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;
}

/** A page can say any date, and one that is still to come would stay at the end of the replies. */
function pastDate(text: string): string {
  const time = Date.parse(text);
  return Number.isNaN(time) || time > Date.now() ? '' : new Date(time).toISOString();
}

/** Only what is safe as a link on the site. */
function webAddress(text: string): string {
  const url = URL.parse(text);
  return url !== null && /^https?:$/.test(url.protocol) ? markdownSafe(url.href) : '';
}

const hostOf = (address: string) => new URL(address).hostname.replace(/^www\./, '');
