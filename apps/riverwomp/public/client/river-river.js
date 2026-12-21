// @ts-check
/**
 * `<river-river opml="…">`: the newest items from an OPML list's feeds, in runs from
 * one feed, as FeedLand's river shows them.
 *
 * Attributes:
 *   opml    the OPML list's URL (required)
 *   server  the River server, defaulting to the one this module came from. The
 *           element puts the bodies that server sends into the page as markup, so
 *           setting it is trusting that server as much as a script on the page.
 *   folder  one of the list's folders, to show only its posts. RiverWomp's own river
 *           page sets it.
 *
 * Changing an attribute while the element is on the page starts it over.
 *
 * The element renders into the light DOM with FeedLand's class names, so the host
 * page's CSS styles it. Item bodies are markup River's server built and checked; on
 * a page that enforces Trusted Types, they go in through a policy named `river`,
 * which the page has to allow (see river-api.js).
 */

import { el, statusMessage } from './dom.js';
import { fetchRiver } from './river-api.js';
import { RiverElement } from './river-element.js';
import { ExpandableBodies } from './river-expand.js';
import { RiverSectionView } from './river-section.js';

/** @typedef {import('./config.js').Config} Config */
/** @typedef {import('./river-api.js').RiverSection} RiverSection */

export class RiverRiver extends RiverElement {
  static observedAttributes = ['opml', 'server', 'folder'];

  /** @type {RiverSectionView[]} */
  #sections = [];

  get #folder() {
    return this.getAttribute('folder') ?? '';
  }

  /** @override */
  get noun() {
    return 'river';
  }

  /** @override */
  connect() {
    this.classList.add('divRiverContainer');
  }

  /** @override */
  disconnect() {
    this.#sections = [];
  }

  /**
   * @override
   * @param {Config} config
   */
  async render(config) {
    const { signal } = this;
    const sections = await fetchRiver(config.server, config.opml, signal, this.#folder);
    if (!signal.aborted) this.#show(sections, signal);
  }

  /**
   * @param {RiverSection[]} sections
   * @param {AbortSignal} signal
   */
  #show(sections, signal) {
    if (sections.length === 0) {
      const place = this.#folder
        ? 'There are no posts in this folder'
        : 'There is nothing in this river';
      this.replaceChildren(statusMessage(`${place} yet.`));
      return;
    }
    const now = new Date();
    this.#sections = sections.map((section) => new RiverSectionView(section, now));
    const display = el(
      'div',
      { className: 'divRiverDisplay' },
      ...this.#sections.map((section) => section.element),
    );
    const bodies = new ExpandableBodies(this, signal);
    this.replaceChildren(display);
    for (const item of this.#sections.flatMap((section) => section.items))
      bodies.watch(item.element);
  }

  /** @override */
  tick() {
    const now = new Date();
    for (const section of this.#sections) section.tick(now);
  }
}

if (!customElements.get('river-river')) {
  customElements.define('river-river', RiverRiver);
}
