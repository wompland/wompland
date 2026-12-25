import { html } from 'hono/html';

import type { Html } from './layout.ts';

export interface DisclosureProps {
  title: Html | string;
  isOpen?: boolean;
  /** For what few people need, or what is inside another box. */
  isQuiet?: boolean;
  /** Classes for the box around it. */
  style?: string;
  /** Attributes by which a script finds it. */
  marks?: Html | string;
}

/** Something that a person opens when they need it. */
export function disclosure(
  { title, isOpen = false, isQuiet = false, style = '', marks = '' }: DisclosureProps,
  body: Html,
): Html {
  return html`<details
    class="collapse collapse-arrow border-2 ${isQuiet ? 'border-base-300' : 'border-base-content'} ${style}"
    ${isOpen ? 'open' : ''}
    ${marks}
  >
    <summary class="collapse-title py-3 ${isQuiet ? 'text-small' : 'font-bold'}">${title}</summary>
    <div class="collapse-content min-w-0">${body}</div>
  </details>`;
}
