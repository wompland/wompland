// @ts-check
/**
 * The server's JSON, parsed into the shapes the elements use. Everything from the
 * network is untrusted: a value of the wrong type is dropped, never passed on.
 * Feeds escape their titles as HTML, so titles and descriptions are read as HTML
 * and kept as plain text, as FeedLand's blogroll showed them.
 */

import { plainText, previewText, safeHref } from './text.js';

/**
 * @typedef {object} Feed
 * @property {string} feedUrl
 * @property {string} title
 * @property {string} description
 * @property {Date | null} whenUpdated  null until River first reads a post from it
 * @property {Date | null} whenChecked  null until River first tries to read it
 * @property {string} error  why River's last read of the feed failed, or ''
 */

/**
 * What a socket frame may change about a feed.
 *
 * @typedef {object} FeedUpdate
 * @property {string} feedUrl
 * @property {string} [title]
 * @property {string} [description]
 * @property {Date} [whenUpdated]
 */

/**
 * @typedef {object} FeedItem
 * @property {string} text
 * @property {string | null} href
 * @property {Date | null} pubDate
 */

/** The most items asked of the server, and the most shown whatever it sends. */
const ITEMS_PER_FEED = 5;

/**
 * @param {string} server
 * @param {string} opmlUrl
 * @param {{ signal: AbortSignal, cache?: RequestCache }} request
 * @returns {Promise<Feed[]>}
 */
export async function fetchFeedList(server, opmlUrl, { signal, cache = 'default' }) {
  const url = endpoint(server, 'getfeedlistfromopml', { url: opmlUrl });
  const body = await getJson(url, signal, cache);
  const list = isRecord(body) && Array.isArray(body.feedlist) ? body.feedlist : [];
  return list.map(parseFeed).filter((feed) => feed !== null);
}

/**
 * @param {string} server
 * @param {string} feedUrl
 * @param {AbortSignal} signal
 * @returns {Promise<FeedItem[]>}
 */
export async function fetchFeedItems(server, feedUrl, signal) {
  const params = { url: feedUrl, maxItems: String(ITEMS_PER_FEED) };
  const body = await getJson(endpoint(server, 'getfeeditems', params), signal);
  const items = Array.isArray(body) ? body.filter(isRecord) : [];
  return items.slice(0, ITEMS_PER_FEED).map(parseItem);
}

/**
 * A feed River holds no posts from has no update time. FeedLand's blogroll leaves it
 * out; this one keeps it, so every feed in the list has a row.
 *
 * @param {unknown} raw
 * @returns {Feed | null}
 */
export function parseFeed(raw) {
  const update = parseFeedUpdate(raw);
  if (!isRecord(raw) || !update) return null;
  return {
    title: '',
    description: '',
    whenUpdated: null,
    ...update,
    whenChecked: parseDate(raw.whenChecked),
    error: optionalString(raw.errorString) ?? '',
  };
}

/**
 * @param {unknown} raw
 * @returns {FeedUpdate | null}
 */
export function parseFeedUpdate(raw) {
  if (!isRecord(raw) || typeof raw.feedUrl !== 'string') return null;
  /** @type {FeedUpdate} */
  const update = { feedUrl: raw.feedUrl };
  if (typeof raw.title === 'string') update.title = plainText(raw.title);
  if (typeof raw.description === 'string') update.description = plainText(raw.description);
  const whenUpdated = parseDate(raw.whenUpdated);
  if (whenUpdated) update.whenUpdated = whenUpdated;
  return update;
}

/**
 * @param {Record<string, unknown>} raw
 * @returns {FeedItem}
 */
function parseItem(raw) {
  const enclosure = isRecord(raw.enclosure) ? raw.enclosure.url : undefined;
  return {
    text: previewText({
      title: optionalString(raw.title),
      description: optionalString(raw.description),
    }),
    href: safeHref(raw.link) ?? safeHref(enclosure),
    pubDate: parseDate(raw.pubDate),
  };
}

/** @param {unknown} value */
function optionalString(value) {
  return typeof value === 'string' ? value : undefined;
}

/**
 * @param {unknown} value
 * @returns {Date | null}
 */
export function parseDate(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @param {string} server
 * @param {string} name
 * @param {Record<string, string>} params
 */
export function endpoint(server, name, params) {
  const url = new URL(name, server);
  url.search = new URLSearchParams(params).toString();
  return url;
}

/**
 * @param {URL} url
 * @param {AbortSignal} signal
 * @param {RequestCache} [cache]
 * @returns {Promise<unknown>}
 */
export async function getJson(url, signal, cache = 'default') {
  const headers = { accept: 'application/json' };
  const response = await fetch(url, { signal, cache, headers });
  const body = await response.json().catch(() => null);
  if (response.ok) return body;
  const message = isRecord(body) && typeof body.message === 'string' ? body.message : '';
  throw new Error(message || `The server answered ${response.status}.`);
}
