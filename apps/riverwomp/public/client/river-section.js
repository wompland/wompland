// @ts-check
/**
 * One run of items from one feed, under a header naming the feed:
 *
 *   div.divRiverSection[data-feedurl]
 *     div.divSectionHeader
 *       span.spFeedPubDate             the feed's pubDate, or else its newest post's here
 *       span.spFeedTitle               favicon and the feed's title, linked
 *     div.divRiverItem …
 */

import { el, setText, svgIcon } from './dom.js';
import { RiverItemView } from './river-item.js';
import { truncate } from './text.js';
import { feedDateText } from './time.js';

/** @typedef {import('./river-api.js').RiverSection} RiverSection */

/** riverviewer.js cuts a feed's title here. */
const MAX_TITLE_LENGTH = 50;
/** riverviewer.js drops these from a feed's domain. */
const DOMAIN_NOISE = ['www.', 'www2.', 'feedproxy.', 'feeds.'];

export class RiverSectionView {
  #pubDate;
  #date = el('span', {
    className: 'spFeedPubDate',
  });

  /**
   * @param {RiverSection} section
   * @param {Date} now
   */
  constructor(section, now) {
    const { pubDate } = section.feed;
    this.#pubDate = pubDate ?? section.items[0]?.pubDate ?? null;
    this.#date.title = pubDate ? 'The feed’s pubDate' : 'The newest post’s pubDate';
    this.items = section.items.map((item) => new RiverItemView(item, now));
    const header = el('div', { className: 'divSectionHeader' }, this.#date, feedTitle(section));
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

/** @param {RiverSection} section */
function feedTitle({ feedUrl, feed, iconUrl }) {
  const text = truncate(feed.title || feedDomain(feedUrl), MAX_TITLE_LENGTH);
  const name = feed.link
    ? el('a', { text, attrs: { href: feed.link, target: '_blank', rel: 'noopener' } })
    : document.createTextNode(text);
  const title = el(
    'span',
    { className: 'spFeedTitle' },
    el('span', { className: 'spFavicon' }, favicon(iconUrl)),
    el('span', { className: 'spHtmlLink', attrs: { dir: 'auto' } }, name),
  );
  if (feed.description) title.title = feed.description;
  return title;
}

/**
 * The feed's icon, or the neutral one when the server sends no picture.
 *
 * @param {string} url
 */
function favicon(url) {
  const icon = el('img', {
    className: 'imgFavIcon',
    attrs: { src: url, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' },
  });
  icon.addEventListener('error', () => icon.replaceWith(neutralIcon()), { once: true });
  return icon;
}

/** A dot and two arcs, the usual sign for a feed. */
function neutralIcon() {
  const icon = svgIcon(
    '0 0 16 16',
    'M3 11a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM1 6a9 9 0 0 1 9 9H8a7 7 0 0 0-7-7zM1 1a14 14 0 0 1 14 14h-2A12 12 0 0 0 1 3z',
  );
  icon.classList.add('imgFavIcon', 'river-icon--none');
  return icon;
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
