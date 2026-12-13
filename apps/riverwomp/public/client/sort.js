// @ts-check
/** The blogroll's two orders and how a click on a sort control changes them. */

/** @typedef {import('./api.js').Feed} Feed */
/** @typedef {'when' | 'title'} SortKey */
/** @typedef {{ key: SortKey, descending: boolean }} Sort */

/** Each key starts in the direction a reader expects: newest first, A to Z. */
const STARTS_DESCENDING = { when: true, title: false };

/** @type {Sort} */
export const DEFAULT_SORT = { key: 'when', descending: STARTS_DESCENDING.when };

/**
 * A click on the active key flips it. A click on the other key starts it fresh.
 *
 * @param {Sort} current
 * @param {SortKey} key
 * @returns {Sort}
 */
export function nextSort(current, key) {
  if (current.key === key) return { key, descending: !current.descending };
  return { key, descending: STARTS_DESCENDING[key] };
}

/**
 * @param {unknown} value
 * @returns {Sort | null}
 */
export function parseSort(value) {
  if (typeof value !== 'object' || value === null) return null;
  const { key, descending } = /** @type {Record<string, unknown>} */ (value);
  if ((key !== 'when' && key !== 'title') || typeof descending !== 'boolean') return null;
  return { key, descending };
}

/** @param {Feed} feed */
const titleKey = (feed) => feed.title.trim().toLowerCase();

/** @param {Feed} feed */
const updatedAt = (feed) => feed.whenUpdated?.getTime() ?? 0;

/**
 * Untitled feeds go last in either direction, and so, by time, do feeds River has
 * never read a post from.
 *
 * @param {Sort} sort
 * @returns {(a: Feed, b: Feed) => number}
 */
export function feedOrder(sort) {
  const sign = sort.descending ? -1 : 1;
  if (sort.key === 'title') {
    return (a, b) => {
      const [left, right] = [titleKey(a), titleKey(b)];
      const blank = Number(left === '') - Number(right === '');
      return blank || sign * left.localeCompare(right);
    };
  }
  return (a, b) => {
    const unread = Number(a.whenUpdated === null) - Number(b.whenUpdated === null);
    return unread || sign * (updatedAt(a) - updatedAt(b));
  };
}
