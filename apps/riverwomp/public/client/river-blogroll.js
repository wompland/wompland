// @ts-check
/**
 * `<river-blogroll opml="…">`: the feeds of an OPML list, newest first, each one
 * opening to its latest items, kept current over the server's socket. After the
 * socket reconnects, it reads the list again for the updates it missed.
 *
 * Attributes:
 *   opml              the OPML list's URL (required)
 *   server            the River server, defaulting to the one this module came from
 *   socket            its socket, defaulting to ws(s)://<server host>/_ws/
 *   max-title-length  longer titles are cut, 60 by default
 *
 * Changing an attribute while the element is on the page starts it over.
 *
 * The element renders into the light DOM with FeedLand's class names, so the host
 * page's CSS styles it. It is the focusable `.divBlogrollContainer` itself. A host
 * whose CSS keys on FeedLand's `#idBlogrollContainer` (cursor shading, focus rules)
 * should give the element `id="idBlogrollContainer"`.
 */

import { fetchFeedItems, fetchFeedList } from './api.js';
import { BlogrollRow } from './blogroll-row.js';
import { el, statusMessage } from './dom.js';
import { recall, remember } from './memory.js';
import { RiverElement } from './river-element.js';
import { DEFAULT_SORT, feedOrder, nextSort } from './sort.js';
import { FeedSocket } from './socket.js';

/** @typedef {import('./api.js').Feed} Feed */
/** @typedef {import('./api.js').FeedUpdate} FeedUpdate */
/** @typedef {import('./sort.js').Sort} Sort */
/** @typedef {import('./sort.js').SortKey} SortKey */

/** @typedef {import('./config.js').Config} Config */

export class RiverBlogroll extends RiverElement {
  static observedAttributes = ['opml', 'server', 'socket', 'max-title-length'];

  /** @type {Map<string, BlogrollRow>} */
  #rows = new Map();
  /** @type {Sort} */
  #sort = DEFAULT_SORT;
  /** @type {string | null} */
  #cursorUrl = null;
  /** @type {FeedSocket | null} */
  #socket = null;
  #table = el('tbody');
  /** @type {Record<SortKey, HTMLButtonElement>} */
  #sortButtons = {
    title: el('button', {
      className: 'spTitleLink',
      text: 'Title',
      attrs: { type: 'button' },
    }),
    when: el('button', {
      className: 'spWhenLink',
      text: 'When',
      attrs: { type: 'button' },
    }),
  };

  /** @override */
  get noun() {
    return 'blogroll';
  }

  /** @override */
  connect() {
    this.classList.add('divBlogrollContainer');
    if (!this.hasAttribute('tabindex')) this.tabIndex = 0;
    const { signal } = this;
    this.addEventListener('keydown', (event) => this.#onKey(event), { signal });
    this.#table.addEventListener('click', (event) => this.#onRowClick(event), { signal });
    for (const key of /** @type {SortKey[]} */ (['title', 'when'])) {
      this.#sortButtons[key].addEventListener('click', () => this.#changeSort(key), {
        signal,
      });
    }
  }

  /** @override */
  disconnect() {
    this.#socket?.close();
    this.#socket = null;
    this.#rows = new Map();
  }

  /**
   * @override
   * @param {Config} config
   */
  async render(config) {
    ({ sort: this.#sort, cursorUrl: this.#cursorUrl } = recall(config.opml));
    const { signal } = this;
    const feeds = await fetchFeedList(config.server, config.opml, { signal });
    if (!signal.aborted) this.#show(feeds, config);
  }

  /**
   * @param {Feed[]} feeds
   * @param {Config} config
   */
  #show(feeds, config) {
    const { signal } = this;
    const loadItems = (/** @type {string} */ feedUrl, /** @type {AbortSignal} */ request) =>
      fetchFeedItems(config.server, feedUrl, AbortSignal.any([signal, request]));
    const options = { maxTitleLength: config.maxTitleLength, loadItems };
    this.#rows = new Map(feeds.map((feed) => [feed.feedUrl, new BlogrollRow(feed, options)]));
    this.#table.replaceChildren();
    const sortLinks = el(
      'div',
      { className: 'divBlogrollSortLinks' },
      this.#sortButtons.title,
      this.#sortButtons.when,
    );
    const table = el('table', { className: 'divBlogrollTable' }, this.#table);
    this.replaceChildren(el('div', { className: 'divBlogroll' }, sortLinks, table));
    if (feeds.length === 0) this.append(statusMessage('This list has no feeds yet.'));
    this.#applySort();
    this.#moveCursor(this.#rows.get(this.#cursorUrl ?? '') ?? this.#ordered()[0]);
    this.#socket = new FeedSocket(config.socket, {
      onUpdate: (update) => this.#onUpdate(update),
      onReconnect: () => void this.#catchUp(config),
    });
  }

  /**
   * A socket update can arrive while this request is out, so a feed changes its row
   * only when the server's state is newer than the row's. A failed request is
   * dropped: the next reconnect tries again.
   *
   * @param {Config} config
   */
  async #catchUp(config) {
    const { signal } = this;
    const request = { signal, cache: /** @type {const} */ ('no-cache') };
    const feeds = await fetchFeedList(config.server, config.opml, request).catch(() => []);
    for (const feed of feeds) {
      const row = this.#rows.get(feed.feedUrl);
      if (row && isNewer(feed, row.feed)) this.#onUpdate(feed);
    }
  }

  /** @returns {BlogrollRow[]} */
  #ordered() {
    const order = feedOrder(this.#sort);
    return [...this.#rows.values()].sort((a, b) => order(a.feed, b.feed));
  }

  #applySort() {
    this.#table.append(...this.#ordered().map((row) => row.element));
    for (const [key, button] of Object.entries(this.#sortButtons)) {
      const active = key === this.#sort.key;
      button.classList.toggle('selected', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }

  /** @param {SortKey} key */
  #changeSort(key) {
    this.#sort = nextSort(this.#sort, key);
    this.#applySort();
    this.#remember();
  }

  /** @param {FeedUpdate | Feed} update */
  #onUpdate(update) {
    const row = this.#rows.get(update.feedUrl);
    if (!row) return;
    row.update(update);
    this.#reposition(row);
  }

  /**
   * Moves one row to where the order puts it, leaving the others in place.
   *
   * @param {BlogrollRow} row
   */
  #reposition(row) {
    const order = feedOrder(this.#sort);
    if (this.#inPlace(row, order)) return;
    const others = [...this.#rows.values()].filter((other) => other !== row);
    const next = others
      .filter((other) => order(row.feed, other.feed) < 0)
      .sort((a, b) => order(a.feed, b.feed))[0];
    if (next) this.#table.insertBefore(row.element, next.element);
    else this.#table.append(row.element);
  }

  /**
   * Whether the row already sits where the order allows, so ties keep their places.
   *
   * @param {BlogrollRow} row
   * @param {(a: Feed, b: Feed) => number} order
   */
  #inPlace(row, order) {
    const rowAt = (/** @type {Element | null} */ element) =>
      [...this.#rows.values()].find((other) => other.element === element);
    const before = rowAt(row.element.previousElementSibling);
    const after = rowAt(row.element.nextElementSibling);
    return (
      (!before || order(before.feed, row.feed) <= 0) && (!after || order(row.feed, after.feed) <= 0)
    );
  }

  /** @override */
  tick() {
    const now = new Date();
    for (const row of this.#rows.values()) row.tick(now);
  }

  /** @param {BlogrollRow | undefined} row */
  #moveCursor(row) {
    if (!row) return;
    this.#rows.get(this.#cursorUrl ?? '')?.setCursor(false);
    this.#cursorUrl = row.feed.feedUrl;
    row.setCursor(true);
    this.#remember();
  }

  /** @param {-1 | 1} step */
  #stepCursor(step) {
    const ordered = /** @type {HTMLTableRowElement[]} */ ([...this.#table.children]);
    const index = ordered.findIndex((tr) => tr.dataset.feedurl === this.#cursorUrl);
    const target = ordered[index + step];
    if (!target) return;
    const row = this.#rows.get(target.dataset.feedurl ?? '');
    this.#moveCursor(row);
    target.scrollIntoView?.({ block: 'nearest' });
  }

  /** @type {Record<string, () => void>} */
  #keyActions = {
    ArrowUp: () => this.#stepCursor(-1),
    ArrowDown: () => this.#stepCursor(1),
    Enter: () => this.#rows.get(this.#cursorUrl ?? '')?.toggle(),
  };

  /**
   * Enter on a button or link is left to that control. With no rows, as while the
   * page's fallback content shows, every key is left to the page.
   *
   * @param {KeyboardEvent} event
   */
  #onKey(event) {
    if (this.#rows.size === 0) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const action = this.#keyActions[event.key];
    if (!action || (event.key === 'Enter' && isControl(event.target))) return;
    event.preventDefault();
    action();
  }

  /**
   * The caret always toggles. Elsewhere in a row, the first click moves the cursor
   * there and a second one toggles. Clicks among the items are left alone.
   *
   * @param {MouseEvent} event
   */
  #onRowClick(event) {
    const target = /** @type {Element} */ (event.target);
    const tr = target.closest('tr');
    const row = this.#rows.get(tr?.dataset.feedurl ?? '');
    if (!row || target.closest('.divNewsPod')) return;
    const onCaret = target.closest('.tdBlogrollWedge') !== null;
    if (onCaret || row.feed.feedUrl === this.#cursorUrl) row.toggle();
    this.#moveCursor(row);
    this.focus({ preventScroll: true });
  }

  #remember() {
    const opml = this.getAttribute('opml');
    if (opml) remember(opml, { sort: this.#sort, cursorUrl: this.#cursorUrl });
  }
}

/**
 * True when the server read posts from the feed later than the row shows, or read
 * the feed again since with no newer posts, which can change why it has none.
 *
 * @param {Feed} fetched
 * @param {Feed} shown
 */
function isNewer(fetched, shown) {
  const [posted, wasPosted] = [time(fetched.whenUpdated), time(shown.whenUpdated)];
  if (posted !== wasPosted) return posted > wasPosted;
  return time(fetched.whenChecked) > time(shown.whenChecked);
}

/** @param {Date | null} date  null is oldest */
const time = (date) => date?.getTime() ?? -1;

/** @param {EventTarget | null} target */
function isControl(target) {
  return target instanceof Element && target.closest('button, a') !== null;
}

if (!customElements.get('river-blogroll')) {
  customElements.define('river-blogroll', RiverBlogroll);
}
