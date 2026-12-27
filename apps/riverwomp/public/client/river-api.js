// @ts-check
/**
 * River's `/api/river`, parsed into what `<river-river>` shows. As in api.js, a value
 * of the wrong type is dropped. Titles and descriptions become plain text and links
 * are checked. An item's body is markup the server rendered from sanitized text. It
 * comes back as a ServerBody, the only way markup enters the page.
 *
 * The server is the sanitizer. A page that enforces Trusted Types takes markup only
 * from a named policy, so this module creates one called `river` when the browser has
 * Trusted Types, and such a page must allow that name: `trusted-types river`. The
 * policy passes what fetchRiver received unchanged. It does not keep markup from
 * other scripts: a script on the page can call fetchRiver, or point an element's
 * `server` attribute, at a server of its choosing, so the page has to trust whatever
 * server it names. If the page refuses the policy, the body shows as plain text.
 *
 * Before a body goes in, it is parsed in an inert document. One holding a script, a
 * frame, an event handler or a `javascript:` URL shows as plain text. River's server
 * never sends any of these, so this is a tripwire for a broken or impostor server, not
 * a sanitizer, and it never refuses a body the server renders.
 */

import { endpoint, getJson, isRecord, parseDate } from './api.js';
import { plainText, safeHref } from './text.js';

export const POLICY_NAME = 'river';

/** Elements River's server never writes. Neither are any outside HTML, such as SVG's. */
const NEVER_ELEMENTS =
  /^(?:script|iframe|object|embed|frame|frameset|base|meta|link|style|form|template|noscript)$/;
/** Attributes River's server never writes: handlers, and URLs it never allows. */
const NEVER_ATTRIBUTES = /^(?:on.*|action|formaction|srcdoc|xlink:href)$/i;
/** Attributes River's server writes only with an http(s) or mailto URL. */
const URL_ATTRIBUTES = new Set(['href', 'src']);
const HTML_NS = 'http://www.w3.org/1999/xhtml';

/**
 * @typedef {{ createHTML(html: string): unknown }} HtmlPolicy
 * @typedef {{ createPolicy(name: string, rules: { createHTML(html: string): string }): HtmlPolicy }} PolicyFactory
 */

const REFUSED = Symbol('refused');
/** @type {HtmlPolicy | null | typeof REFUSED | undefined} */
let policy;

/** @returns {HtmlPolicy | null | typeof REFUSED} */
function htmlPolicy() {
  if (policy !== undefined) return policy;
  const factory = /** @type {{ trustedTypes?: PolicyFactory }} */ (globalThis).trustedTypes;
  try {
    policy = factory ? factory.createPolicy(POLICY_NAME, { createHTML: asSent }) : null;
  } catch {
    policy = REFUSED;
  }
  return policy;
}

/** @param {string} html */
const asSent = (html) => html;

/**
 * True when the markup, parsed where nothing in it can load or run, holds what River's
 * server never writes.
 *
 * @param {unknown} markup  a string, or the policy's TrustedHTML
 */
function neverServed(markup) {
  const root = document.implementation.createHTMLDocument('').createElement('div');
  root.innerHTML = /** @type {string} */ (markup);
  return [...root.querySelectorAll('*')].some(isNeverServed);
}

/** @param {Element} element */
function isNeverServed(element) {
  if (element.namespaceURI !== HTML_NS || NEVER_ELEMENTS.test(element.localName)) return true;
  return [...element.attributes].some(
    ({ name, value }) =>
      NEVER_ATTRIBUTES.test(name) || (URL_ATTRIBUTES.has(name) && isScriptUrl(value)),
  );
}

/** @param {string} value */
function isScriptUrl(value) {
  const base = document.baseURI;
  return URL.canParse(value, base) && new URL(value, base).protocol === 'javascript:';
}

/** Only fetchRiver holds this, so only fetchRiver makes a ServerBody. */
const MAKER = Symbol('fetchRiver');

/** An item body as River's server sent it to fetchRiver. */
export class ServerBody {
  #html;

  /**
   * @param {symbol} maker
   * @param {string} html
   */
  constructor(maker, html) {
    if (maker !== MAKER) throw new TypeError('Only fetchRiver makes a ServerBody.');
    this.#html = html;
  }

  /**
   * Replaces the element's content with the body.
   *
   * @param {Element} element
   */
  put(element) {
    const markup = this.#markup();
    if (markup === null || neverServed(markup)) element.textContent = plainText(this.#html);
    else element.innerHTML = /** @type {string} */ (markup);
  }

  /** @returns {unknown} */
  #markup() {
    const rules = htmlPolicy();
    if (rules === REFUSED) return null;
    return rules ? rules.createHTML(this.#html) : this.#html;
  }
}

/**
 * @typedef {object} RiverFeed
 * @property {string} title
 * @property {string | null} link
 * @property {string} description
 * @property {Date | null} pubDate
 */

/**
 * @typedef {object} RiverItem
 * @property {string} id
 * @property {Date | null} pubDate
 * @property {string | null} link
 * @property {ServerBody} body
 * @property {string | null} imageUrl  an image enclosure, shown under the body
 * @property {string | null} audioUrl  an audio enclosure, played under the body
 * @property {string | null} enclosureUrl  any enclosure but an image, behind a button
 */

/**
 * @typedef {object} RiverSection
 * @property {string} feedUrl
 * @property {string} iconUrl  where the server has the feed's icon, if it has one
 * @property {RiverFeed} feed
 * @property {RiverItem[]} items
 */

/**
 * @param {string} server
 * @param {string} opmlUrl
 * @param {AbortSignal} signal
 * @param {string} [folder]  only this folder's posts, or every post when empty
 * @returns {Promise<RiverSection[]>}
 */
export async function fetchRiver(server, opmlUrl, signal, folder = '') {
  /** @type {Record<string, string>} */
  const params = folder ? { url: opmlUrl, folder } : { url: opmlUrl };
  const body = await getJson(endpoint(server, 'api/river', params), signal);
  if (!isRecord(body) || !Array.isArray(body.sections)) return [];
  const feeds = isRecord(body.feeds) ? body.feeds : {};
  return body.sections
    .map((section) => parseSection(section, feeds, server))
    .filter((section) => section !== null);
}

/**
 * @param {unknown} raw
 * @param {Record<string, unknown>} feeds
 * @param {string} server
 * @returns {RiverSection | null}
 */
function parseSection(raw, feeds, server) {
  if (!isRecord(raw) || typeof raw.feedUrl !== 'string') return null;
  const items = Array.isArray(raw.items) ? raw.items.map(parseItem) : [];
  return {
    feedUrl: raw.feedUrl,
    iconUrl: endpoint(server, 'api/icon', { url: raw.feedUrl }).href,
    feed: parseFeed(feeds[raw.feedUrl]),
    items: items.filter((item) => item !== null),
  };
}

/**
 * @param {unknown} raw
 * @returns {RiverFeed}
 */
function parseFeed(raw) {
  const feed = isRecord(raw) ? raw : {};
  return {
    title: plainText(text(feed.title)),
    link: safeHref(feed.link),
    description: plainText(text(feed.description)),
    pubDate: parseDate(feed.pubDate),
  };
}

/**
 * @param {unknown} raw
 * @returns {RiverItem | null}
 */
function parseItem(raw) {
  if (!isRecord(raw) || typeof raw.body !== 'string') return null;
  const enclosure = isRecord(raw.enclosure) ? raw.enclosure : {};
  const url = safeHref(enclosure.url);
  const type = text(enclosure.type);
  const isImage = type.startsWith('image/');
  return {
    id: typeof raw.id === 'number' ? String(raw.id) : '',
    pubDate: parseDate(raw.pubDate),
    link: safeHref(raw.link),
    body: new ServerBody(MAKER, raw.body),
    imageUrl: isImage ? url : null,
    audioUrl: type.startsWith('audio/') ? url : null,
    enclosureUrl: isImage ? null : url,
  };
}

/** @param {unknown} value */
function text(value) {
  return typeof value === 'string' ? value : '';
}
