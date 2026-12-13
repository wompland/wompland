// @ts-check
/**
 * What `<river-blogroll>` and `<river-river>` share. Connecting reads the attributes,
 * loads, shows what loaded, and ticks once a minute. Disconnecting aborts all of it,
 * and changing an attribute while connected starts it over.
 */

import { readConfig } from './config.js';
import { statusMessage } from './dom.js';
import { MINUTE } from './time.js';

/** @typedef {import('./config.js').Config} Config */

export class RiverElement extends HTMLElement {
  #session = new AbortController();
  /** Between `connectedCallback` and `disconnectedCallback`. */
  #started = false;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  #clock;

  /** Aborted when the element disconnects. */
  get signal() {
    return this.#session.signal;
  }

  connectedCallback() {
    this.#started = true;
    this.#session = new AbortController();
    this.connect();
    void this.#start();
  }

  /**
   * A browser upgrading markup calls this for each attribute on the connected
   * element before `connectedCallback`, so only a started element starts over.
   *
   * @param {string} _name
   * @param {string | null} oldValue
   * @param {string | null} newValue
   */
  attributeChangedCallback(_name, oldValue, newValue) {
    if (!this.#started || oldValue === newValue) return;
    this.disconnectedCallback();
    this.connectedCallback();
  }

  disconnectedCallback() {
    this.#started = false;
    this.#session.abort();
    clearInterval(this.#clock);
    this.disconnect();
  }

  async #start() {
    const config = readConfig(this, import.meta.url);
    if (typeof config === 'string') {
      this.replaceChildren(statusMessage(config, { error: true }));
      return;
    }
    this.replaceChildren(statusMessage(`Loading the ${this.noun}…`));
    const { signal } = this;
    try {
      await this.render(config);
      if (signal.aborted) return;
      this.#clock = setInterval(() => this.tick(), MINUTE);
    } catch (error) {
      if (signal.aborted) return;
      const reason = error instanceof Error ? error.message : String(error);
      this.replaceChildren(
        statusMessage(`Could not load the ${this.noun}. ${reason}`, { error: true }),
      );
    }
  }

  /** What the status messages call it. */
  get noun() {
    return this.localName;
  }

  /** Sets up anything the session's signal tears down. */
  connect() {}

  /** Tears down what the signal does not. */
  disconnect() {}

  /**
   * Loads what the attributes name and shows it, unless `signal` aborted meanwhile.
   *
   * @param {Config} config
   * @returns {Promise<void>}
   */
  async render(config) {
    throw new Error(`${this.localName} has no way to show ${config.opml}`);
  }

  /** Runs once a minute after `render`, to bring relative times up to date. */
  tick() {}
}
