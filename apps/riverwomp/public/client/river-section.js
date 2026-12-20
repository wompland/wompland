// @ts-check
/**
 * One run of items from one feed, under a header naming the feed:
 *
 *   div.divRiverSection[data-feedurl]
 *     div.divSectionHeader
 *       span.spFeedPubDate             the feed's pubDate
 *       span.spFeedTitle               favicon and the feed's title, linked
 *     div.divRiverItem …
 */

import { el, setText } from './dom.js';
import { RiverItemView } from './river-item.js';
import { truncate } from './text.js';
import { feedDateText } from './time.js';

/** @typedef {import('./river-api.js').RiverSection} RiverSection */
/** @typedef {import('./river-api.js').RiverFeed} RiverFeed */

/** riverviewer.js cuts a feed's title here. */
const MAX_TITLE_LENGTH = 50;
const FAVICONS = 'https://icons.duckduckgo.com/ip3/';
/** riverviewer.js drops these from a feed's domain before asking for its icon. */
const DOMAIN_NOISE = ['www.', 'www2.', 'feedproxy.', 'feeds.'];

export class RiverSectionView {
  #pubDate;
  #date = el('span', {
    className: 'spFeedPubDate',
    attrs: { title: 'The feed’s pubDate' },
  });

  /**
   * @param {RiverSection} section
   * @param {Date} now
   */
  constructor(section, now) {
    this.#pubDate = section.feed.pubDate;
    this.items = section.items.map((item) => new RiverItemView(item, now));
    const header = el(
      'div',
      { className: 'divSectionHeader' },
      this.#date,
      feedTitle(section.feedUrl, section.feed),
    );
    this.element = el(
      'div',
      { className: 'divRiverSection', attrs: { 'data-feedurl': section.feedUrl } },
      header,
      ...this.items.map((item) => item.element),
    );
    this.tick(now);
  }

  /** @param {Date} now */
  tick(now) {
    setText(this.#date, feedDateText(this.#pubDate, now));
    for (const item of this.items) item.tick(now);
  }
}

/**
 * @param {string} feedUrl
 * @param {RiverFeed} feed
 */
function feedTitle(feedUrl, feed) {
  const domain = feedDomain(feedUrl);
  const text = truncate(feed.title || domain, MAX_TITLE_LENGTH);
  const name = feed.link
    ? el('a', { text, attrs: { href: feed.link, target: '_blank', rel: 'noopener' } })
    : document.createTextNode(text);
  const title = el(
    'span',
    { className: 'spFeedTitle' },
    el('span', { className: 'spFavicon' }, favicon(domain)),
    el('span', { className: 'spHtmlLink', attrs: { dir: 'auto' } }, name),
  );
  if (feed.description) title.title = feed.description;
  return title;
}

/** @param {string} domain */
function favicon(domain) {
  return el('img', {
    className: 'imgFavIcon',
    attrs: {
      src: `${FAVICONS}${encodeURIComponent(domain)}.ico`,
      alt: '',
      loading: 'lazy',
      referrerpolicy: 'no-referrer',
    },
  });
}

/** @param {string} feedUrl */
export function feedDomain(feedUrl) {
  let host;
  try {
    host = new URL(feedUrl).hostname;
  } catch {
    return '';
  }
  return DOMAIN_NOISE.reduce((domain, noise) => domain.replace(noise, ''), host);
}
