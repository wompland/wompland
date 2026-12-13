// @ts-check
/**
 * What a blogroll remembers between visits: its order and the feed under the
 * cursor, kept per OPML list. Storage can be missing, full, or blocked, so every
 * access is allowed to fail.
 */

import { DEFAULT_SORT, parseSort } from './sort.js';

/** @typedef {import('./sort.js').Sort} Sort */
/** @typedef {{ sort: Sort, cursorUrl: string | null }} Memory */

/** @param {string} opmlUrl */
const storageKey = (opmlUrl) => `river-blogroll:${opmlUrl}`;

/**
 * @param {string} opmlUrl
 * @returns {Memory}
 */
export function recall(opmlUrl) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(opmlUrl)) ?? 'null');
    return {
      sort: parseSort(saved?.sort) ?? DEFAULT_SORT,
      cursorUrl: typeof saved?.cursorUrl === 'string' ? saved.cursorUrl : null,
    };
  } catch {
    return { sort: DEFAULT_SORT, cursorUrl: null };
  }
}

/**
 * @param {string} opmlUrl
 * @param {Memory} memory
 */
export function remember(opmlUrl, memory) {
  try {
    localStorage.setItem(storageKey(opmlUrl), JSON.stringify(memory));
  } catch {
    // A reader who blocks storage just starts fresh next time.
  }
}
