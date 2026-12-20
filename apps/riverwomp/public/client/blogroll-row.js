// @ts-check
/**
 * One feed's row in the blogroll, with FeedLand's class names and nesting so that
 * stylesheets written for FeedLand's blogroll still apply.
 *
 *   tr.trBlogrollFeed[data-feedurl]
 *     td.tdBlogrollWedge > button          opens and closes the row
 *     td.tdBlogrollFeedTitle
 *       span.spTimeContainer > span.spWhenUpdated
 *       span.spTitleString
 *       div.divNewsPod > ul.ulFeedItems > li.liFeedItem
 *         span.spTextPreview, span.spItemPubdate > a
 *
 * A feed River holds no posts from has no time, and its row gets NEVER_UPDATED, with
 * the reason (not read yet, could not read, or no recent posts) as its tooltip.
 */

import { caretIcon, el, setText, statusMessage } from './dom.js';
import { truncate } from './text.js';
import { relativeTime, shortRelativeTime } from './time.js';

/** @typedef {import('./api.js').Feed} Feed */
/** @typedef {import('./api.js').FeedUpdate} FeedUpdate */
/** @typedef {import('./api.js').FeedItem} FeedItem */

/**
 * @typedef {object} RowOptions
 * @property {number} maxTitleLength
 * @property {(feedUrl: string, signal: AbortSignal) => Promise<FeedItem[]>} loadItems
 */

/**
 * What the row's pod holds. A failed request shows its error only over the
 * loading message: items, or "No recent items.", outlast a failed refresh.
 *
 * @typedef {'closed' | 'loading' | 'shown' | 'failed'} PodState
 */

const NEVER_UPDATED = 'river-feed--never-updated';

let nextPodId = 0;

export class BlogrollRow {
  /** @type {HTMLTableRowElement} */
  element;
  #feed;
  #options;
  /** @type {PodState} */
  #pod = 'closed';
  /**
   * The items request in flight. Closing aborts it, and an answer to any other
   * request is dropped.
   *
   * @type {AbortController | null}
   */
  #request = null;
  /** A socket update arrived while `#request` was in flight. */
  #refreshAfter = false;
  /** @type {{ link: HTMLAnchorElement, pubDate: Date }[]} */
  #itemTimes = [];
  #parts;

  /**
   * @param {Feed} feed
   * @param {RowOptions} options
   */
  constructor(feed, options) {
    this.#feed = feed;
    this.#options = options;
    this.#parts = buildParts(`river-pod-${nextPodId++}`);
    this.element = buildRow(feed.feedUrl, this.#parts);
    this.#renderFeed(new Date());
  }

  get feed() {
    return this.#feed;
  }

  get expanded() {
    return this.#pod !== 'closed';
  }

  /** @param {boolean} isCursor */
  setCursor(isCursor) {
    this.element.classList.toggle('trBlogrollCursor', isCursor);
  }

  /**
   * However many updates arrive, an open row has at most one request in flight and
   * one more queued behind it.
   *
   * @param {FeedUpdate | Feed} update
   */
  update(update) {
    this.#feed = { ...this.#feed, ...update };
    this.#renderFeed(new Date());
    if (!this.expanded) return;
    if (this.#request) this.#refreshAfter = true;
    else void this.#load();
  }

  toggle() {
    if (this.expanded) this.#close();
    else this.#open();
  }

  /** @param {Date} now */
  tick(now) {
    const { whenUpdated } = this.#feed;
    setText(this.#parts.when, whenUpdated ? shortRelativeTime(whenUpdated, now) : '');
    for (const { link, pubDate } of this.#itemTimes) {
      setText(link, relativeTime(pubDate, now));
    }
  }

  /** @param {Date} now */
  #renderFeed(now) {
    const { title, whenUpdated } = this.#feed;
    const shown = truncate(title.trim(), this.#options.maxTitleLength) || '[empty]';
    setText(this.#parts.title, shown);
    this.#parts.button.setAttribute('aria-label', shown);
    this.element.classList.toggle(NEVER_UPDATED, whenUpdated === null);
    const tooltip = whenUpdated === null ? neverUpdatedHint(this.#feed) : this.#feed.description;
    if (tooltip) this.#parts.titleCell.title = tooltip;
    else this.#parts.titleCell.removeAttribute('title');
    this.tick(now);
  }

  #open() {
    this.#setPod('loading');
    this.#parts.pod.replaceChildren(statusMessage('Loading…'));
    void this.#load();
  }

  #close() {
    this.#request?.abort();
    this.#request = null;
    this.#refreshAfter = false;
    this.#setPod('closed');
    this.#parts.pod.replaceChildren();
    this.#itemTimes = [];
  }

  async #load() {
    const request = new AbortController();
    this.#request = request;
    this.#refreshAfter = false;
    try {
      const items = await this.#options.loadItems(this.#feed.feedUrl, request.signal);
      if (request === this.#request) this.#renderItems(items);
    } catch {
      if (request === this.#request) this.#showFailure();
    }
    if (request !== this.#request) return;
    this.#request = null;
    if (this.#refreshAfter) void this.#load();
  }

  #showFailure() {
    if (this.#pod !== 'loading') return;
    this.#setPod('failed');
    this.#parts.pod.replaceChildren(
      statusMessage('Could not load this feed’s items.', { error: true }),
    );
  }

  /** @param {PodState} state */
  #setPod(state) {
    this.#pod = state;
    this.#parts.button.setAttribute('aria-expanded', String(this.expanded));
    this.#parts.pod.hidden = !this.expanded;
  }

  /**
   * An item with neither text nor a link is left out, since a blank line leads
   * nowhere. One with a link but no text shows only its dated link.
   *
   * @param {FeedItem[]} items
   */
  #renderItems(items) {
    const now = new Date();
    this.#itemTimes = [];
    this.#setPod('shown');
    const shown = items.filter((item) => item.text !== '' || item.href !== null);
    if (shown.length === 0) {
      this.#parts.pod.replaceChildren(statusMessage('No recent items.'));
      return;
    }
    const list = el('ul', { className: 'ulFeedItems' });
    for (const item of shown) list.append(this.#itemElement(item, now));
    this.#parts.pod.replaceChildren(list);
  }

  /**
   * @param {FeedItem} item
   * @param {Date} now
   */
  #itemElement(item, now) {
    // The space lets the date wrap to the next line on its own.
    const pubDate = el('span', { className: 'spItemPubdate', text: ' ' });
    if (item.href) {
      const text = item.pubDate ? relativeTime(item.pubDate, now) : 'Link';
      // Its own direction, or "5 min" reads "min 5" after right-to-left text.
      const attrs = { href: item.href, target: '_blank', rel: 'noopener', dir: 'auto' };
      const link = el('a', { text, attrs });
      if (item.pubDate) this.#itemTimes.push({ link, pubDate: item.pubDate });
      pubDate.append(link);
    }
    const text = el('span', { className: 'spTextPreview', text: item.text });
    return el('li', { className: 'liFeedItem', attrs: { dir: 'auto' } }, text, pubDate);
  }
}

/** @param {Feed} feed */
function neverUpdatedHint({ error, whenChecked }) {
  if (error) return `River could not read this feed: ${error}`;
  if (whenChecked) return 'River read this feed and found no recent posts.';
  return 'River has not read this feed yet.';
}

/** @param {string} podId */
function buildParts(podId) {
  const button = el(
    'button',
    {
      attrs: {
        type: 'button',
        tabindex: '-1',
        'aria-expanded': 'false',
        'aria-controls': podId,
      },
    },
    caretIcon(),
  );
  const pod = el('div', { className: 'divNewsPod', attrs: { id: podId } });
  pod.hidden = true;
  return {
    button,
    pod,
    when: el('span', { className: 'spWhenUpdated' }),
    title: el('span', { className: 'spTitleString', attrs: { dir: 'auto' } }),
    titleCell: el('td', { className: 'tdBlogrollFeedTitle' }),
  };
}

/**
 * @param {string} feedUrl
 * @param {ReturnType<typeof buildParts>} parts
 */
function buildRow(feedUrl, parts) {
  const time = el('span', { className: 'spTimeContainer' }, parts.when);
  parts.titleCell.append(time, parts.title, parts.pod);
  const wedge = el('td', { className: 'tdBlogrollWedge' }, parts.button);
  return el(
    'tr',
    { className: 'trBlogrollFeed', attrs: { 'data-feedurl': feedUrl } },
    wedge,
    parts.titleCell,
  );
}
