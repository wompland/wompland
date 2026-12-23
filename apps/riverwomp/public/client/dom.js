// @ts-check
/**
 * Element builders. Text only ever goes in through `textContent` and attribute
 * values, so no feed string is parsed as markup.
 */

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {{ className?: string, text?: string, attrs?: Record<string, string> }} [options]
 * @param {...Node} children
 * @returns {HTMLElementTagNameMap[K]}
 */
export function el(tag, options = {}, ...children) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  for (const [name, value] of Object.entries(options.attrs ?? {})) {
    node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}

/**
 * Sets an element's text only when it changed, so a minute tick that changes
 * nothing touches nothing.
 *
 * @param {Element} node
 * @param {string} text
 */
export function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

/**
 * A message in place of content: loading, empty, or failed.
 *
 * @param {string} text
 * @param {{ error?: boolean }} [options]
 */
export function statusMessage(text, { error = false } = {}) {
  return el('p', {
    className: error ? 'river-status river-status--error' : 'river-status',
    text,
    attrs: { role: error ? 'alert' : 'status' },
  });
}

const SVG = 'http://www.w3.org/2000/svg';

/**
 * A picture in one path, in the colour of the text around it.
 *
 * @param {string} viewBox
 * @param {string} shape  the path's `d`
 */
export function svgIcon(viewBox, shape) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', shape);
  path.setAttribute('fill', 'currentColor');
  svg.append(path);
  return svg;
}

/** A right-pointing triangle. CSS turns it down when its row is open. */
export const caretIcon = () => svgIcon('0 0 8 12', 'M1 1l6 5-6 5z');
