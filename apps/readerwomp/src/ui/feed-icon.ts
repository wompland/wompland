import { html } from 'hono/html';

import type { Html } from './layout.ts';

/** Always shows something, because ReaderWomp answers with a letter for a feed without an icon. */
export function feedIcon(feedId: number): Html {
  return html`<img
    class="feed-icon"
    src="/icons/${feedId}"
    alt=""
    width="16"
    height="16"
    loading="lazy"
    decoding="async"
    fetchpriority="low"
  />`;
}
