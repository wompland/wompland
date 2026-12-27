// @ts-check
/**
 * One river item in riverviewer.js's markup: the body the server built, an image
 * enclosure under it, a player for an audio enclosure, and a footer with the item's
 * time and a link to any enclosure but an image.
 *
 *   div.divRiverItem[data-id]
 *     div.divRiverItemBody            the body, then div.divRiverItemImageEnclosure
 *     button.river-more               opens a body the height cap cuts off
 *     audio.river-audio               plays an audio enclosure
 *     div.divRiverItemFooter
 *       span.spRiverItemPermalink     a link to the item, its text the time
 *       span.spEnclosureButton        a link to the enclosure
 */

import { el, setText, svgIcon } from './dom.js';
import { longRelativeTime } from './time.js';

/** @typedef {import('./river-api.js').RiverItem} RiverItem */

const NEW_TAB = { target: '_blank', rel: 'noopener' };

export class RiverItemView {
  /** @type {RiverItem} */
  #item;
  /** @type {HTMLElement | null} */
  #when = null;

  /**
   * @param {RiverItem} item
   * @param {Date} now
   */
  constructor(item, now) {
    this.#item = item;
    const body = el('div', { className: 'divRiverItemBody', attrs: { dir: 'auto' } });
    item.body.put(body);
    followOwnText(body);
    if (item.imageUrl) body.append(imageEnclosure(item.imageUrl));
    const more = el('button', {
      className: 'river-more',
      text: 'Show more',
      attrs: { type: 'button', 'aria-expanded': 'false', hidden: '' },
    });
    this.element = el(
      'div',
      { className: 'divRiverItem', attrs: { 'data-id': item.id } },
      body,
      more,
      ...(item.audioUrl ? [audioPlayer(item.audioUrl)] : []),
      this.#footer(),
    );
    this.tick(now);
  }

  /** @param {Date} now */
  tick(now) {
    const when = this.#item.pubDate;
    if (!this.#when || !when) return;
    const text = longRelativeTime(when, now);
    setText(this.#when, text);
    if (this.#when instanceof HTMLAnchorElement) setLabel(this.#when, postedLabel(text));
  }

  #footer() {
    const footer = el('div', { className: 'divRiverItemFooter' });
    if (this.#item.pubDate) footer.append(this.#permalink());
    if (this.#item.enclosureUrl) footer.append(enclosureButton(this.#item.enclosureUrl));
    return footer;
  }

  #permalink() {
    const { link } = this.#item;
    this.#when = link ? el('a', { attrs: { href: link, ...NEW_TAB } }) : el('span');
    return el(
      'span',
      { className: 'spRiverItemPermalink', attrs: { title: 'Links to item, on web' } },
      this.#when,
    );
  }
}

/**
 * A post's title and its text can run in different directions, so each follows its
 * own. A post without a title follows the body's `dir`.
 *
 * @param {Element} body
 */
function followOwnText(body) {
  for (const part of body.querySelectorAll(':scope > .divTitledItem > *'))
    part.setAttribute('dir', 'auto');
}

/**
 * A link's name has to contain its visible text, and "5 minutes" alone does not
 * say what the link is.
 *
 * @param {string} text
 */
function postedLabel(text) {
  return `Posted ${text}${/^\d/.test(text) ? ' ago' : ''}`;
}

/**
 * @param {Element} element
 * @param {string} label
 */
function setLabel(element, label) {
  if (element.getAttribute('aria-label') !== label) element.setAttribute('aria-label', label);
}

/** @param {string} url */
function imageEnclosure(url) {
  const image = el('img', { attrs: { src: url, alt: '', loading: 'lazy' } });
  const frame = el('div', { className: 'divInlineImage' }, image);
  return el('div', { className: 'divRiverItemImageEnclosure' }, frame);
}

/**
 * A river can hold hundreds of episodes, so none loads before someone plays it.
 *
 * @param {string} url
 */
function audioPlayer(url) {
  return el('audio', {
    className: 'river-audio',
    attrs: { src: url, controls: '', preload: 'none', 'aria-label': 'Audio of this post' },
  });
}

/** @param {string} url */
function enclosureButton(url) {
  const tip = 'Listen to or view the enclosure.';
  const link = el('a', { attrs: { href: url, ...NEW_TAB, 'aria-label': tip } }, headphonesIcon());
  return el('span', { className: 'spEnclosureButton', attrs: { title: tip } }, link);
}

/** Headphones, the icon riverviewer.js shows for an enclosure. */
const headphonesIcon = () =>
  svgIcon(
    '0 0 512 512',
    'M256 80C141.1 80 48 173.1 48 288v104c0 13.3-10.7 24-24 24S0 405.3 0 392V288C0 146.6 114.6 32 256 32s256 114.6 256 256v104c0 13.3-10.7 24-24 24s-24-10.7-24-24V288c0-114.9-93.1-208-208-208zM80 352c0-35.3 28.7-64 64-64h16c17.7 0 32 14.3 32 32v128c0 17.7-14.3 32-32 32h-16c-35.3 0-64-28.7-64-64V352zm288-64c35.3 0 64 28.7 64 64v64c0 35.3-28.7 64-64 64h-16c-17.7 0-32-14.3-32-32V320c0-17.7 14.3-32 32-32h16z',
  );
