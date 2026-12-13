// @ts-check
/**
 * River's height cap on item bodies. river.css caps each `.divRiverItemBody`, and
 * CSS cannot ask whether a box overflows, so each body is measured here: one that is
 * cut off gets `river-item--clipped`, and its item's `.river-more` button shows. The
 * button, or a click on the body that is not on a link or the end of a selection,
 * opens and closes it.
 *
 * A body is measured when it is first laid out, when its box changes size, and when
 * a picture in it loads or fails. A picture that fails gets `river-img--broken`,
 * which river.css hides.
 */

const CLIPPED = 'river-item--clipped';
const EXPANDED = 'river-item--expanded';

export class ExpandableBodies {
  /** @type {ResizeObserver | null} */
  #observer = null;

  /**
   * @param {Element} root  holds every item, now and later
   * @param {AbortSignal} signal  ends the listening
   */
  constructor(root, signal) {
    if (typeof ResizeObserver === 'function') {
      this.#observer = new ResizeObserver((entries) => {
        for (const entry of entries) measure(entry.target);
      });
      signal.addEventListener('abort', () => this.#observer?.disconnect());
    }
    const options = { signal, capture: true };
    root.addEventListener('load', (event) => remeasure(event.target), options);
    root.addEventListener('error', (event) => onImageError(event.target), options);
    root.addEventListener('click', (event) => onClick(event), { signal });
  }

  /** @param {Element} item  a `.divRiverItem` */
  watch(item) {
    const body = item.querySelector('.divRiverItemBody');
    if (body) this.#observer?.observe(body);
  }
}

/**
 * An opened body is left alone: with the cap lifted it never overflows, and
 * clearing the mark would leave no way to close it.
 *
 * @param {Element} body
 */
export function measure(body) {
  if (body.classList.contains(EXPANDED)) return;
  const clipped = body.scrollHeight > body.clientHeight + 1;
  body.classList.toggle(CLIPPED, clipped);
  const button = moreButton(body);
  if (button) button.hidden = !clipped;
}

/** @param {EventTarget | null} target */
function remeasure(target) {
  const body = target instanceof Element ? target.closest('.divRiverItemBody') : null;
  if (body) measure(body);
}

/** @param {EventTarget | null} target */
function onImageError(target) {
  if (!(target instanceof HTMLImageElement)) return;
  target.classList.add('river-img--broken');
  remeasure(target);
}

/** @param {Event} event */
function onClick(event) {
  const target = /** @type {Element} */ (event.target);
  const button = target.closest('.river-more');
  if (button) {
    toggle(button.parentElement?.querySelector('.divRiverItemBody') ?? null);
    return;
  }
  if (target.closest('a') || String(getSelection()).length > 0) return;
  const body = target.closest('.divRiverItemBody');
  if (body && isOpenable(body)) toggle(body);
}

/** @param {Element} body */
function isOpenable(body) {
  return body.classList.contains(CLIPPED) || body.classList.contains(EXPANDED);
}

/** @param {Element | null} body */
function toggle(body) {
  if (!body) return;
  const expanded = body.classList.toggle(EXPANDED);
  const button = moreButton(body);
  if (!button) return;
  button.setAttribute('aria-expanded', String(expanded));
  button.textContent = expanded ? 'Show less' : 'Show more';
}

/** @param {Element} body */
function moreButton(body) {
  const button = body.parentElement?.querySelector(':scope > .river-more');
  return button instanceof HTMLButtonElement ? button : null;
}
