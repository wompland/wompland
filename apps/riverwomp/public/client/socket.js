// @ts-check
/** The server's `/_ws/` feed, which announces each feed that gets new items. */

import { parseFeedUpdate } from './api.js';

/** @typedef {import('./api.js').FeedUpdate} FeedUpdate */

/**
 * @typedef {object} SocketListener
 * @property {(update: FeedUpdate) => void} onUpdate
 * @property {() => void} onReconnect  after each connection that followed a failed or
 *   lost one: the server does not replay the updates sent while the socket was down
 */

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 60_000;
/**
 * A connection must stay open this long before the backoff starts over, so a
 * server that accepts and then drops every connection is still retried slowly.
 */
const STABLE_MS = 30_000;
const VERB = 'updatedFeed';

/**
 * A frame is `updatedFeed\r{json feed record}`. Anything else is ignored.
 *
 * @param {unknown} data
 * @returns {FeedUpdate | null}
 */
export function parseFrame(data) {
  if (typeof data !== 'string') return null;
  const split = data.indexOf('\r');
  if (split < 0 || data.slice(0, split) !== VERB) return null;
  try {
    return parseFeedUpdate(JSON.parse(data.slice(split + 1)));
  } catch {
    return null;
  }
}

/**
 * Doubles from one second up to a minute, with jitter so that a restarted server
 * is not met by every reader at once.
 *
 * @param {number} attempt
 */
export function retryDelay(attempt) {
  const ceiling = Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** attempt);
  return ceiling / 2 + Math.random() * (ceiling / 2);
}

/**
 * Stays connected, reconnecting after each drop, until `close()`. Live updates are
 * optional, so a socket that cannot even be created (a `ws:` URL on an https
 * page) is retried like a dropped one rather than thrown to the caller.
 */
export class FeedSocket {
  /** @type {WebSocket | null} */
  #socket = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  #retry;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  #stable;
  #attempt = 0;
  #closed = false;
  #retried = false;
  #url;
  #listener;

  /**
   * @param {string} url
   * @param {SocketListener} listener
   */
  constructor(url, listener) {
    this.#url = url;
    this.#listener = listener;
    this.#connect();
  }

  close() {
    this.#closed = true;
    clearTimeout(this.#retry);
    clearTimeout(this.#stable);
    this.#socket?.close();
    this.#socket = null;
  }

  #connect() {
    let socket;
    try {
      socket = new WebSocket(this.#url);
    } catch {
      this.#scheduleRetry();
      return;
    }
    socket.addEventListener('open', () => {
      this.#stable = setTimeout(() => (this.#attempt = 0), STABLE_MS);
      if (this.#retried) this.#listener.onReconnect();
    });
    socket.addEventListener('message', (event) => {
      const update = parseFrame(event.data);
      if (update) this.#listener.onUpdate(update);
    });
    socket.addEventListener('close', () => this.#scheduleRetry());
    this.#socket = socket;
  }

  #scheduleRetry() {
    clearTimeout(this.#stable);
    if (this.#closed) return;
    this.#retried = true;
    this.#retry = setTimeout(() => this.#connect(), retryDelay(this.#attempt));
    this.#attempt += 1;
  }
}
