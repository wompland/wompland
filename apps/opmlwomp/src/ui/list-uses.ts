import type { ListUse } from '@wompland/domain';
import { html } from 'hono/html';

import type { Html } from './layout.ts';

/** A place in another womp that uses the list. */
export interface ShownListUse extends Pick<ListUse, 'title' | 'url'> {
  womp: string;
}

/** Leads to the places in other womps that use the list. */
export function listUses(uses: ShownListUse[]): Html {
  if (uses.length === 0) return html``;
  return html`<nav
    class="text-small mb-4 flex flex-wrap items-center gap-x-4 gap-y-2"
    aria-label="Where you use this list"
  >
    ${uses.map(
      ({ womp, title, url }) =>
        html`<a class="link" href="${url}"
          >Open in ${womp}${title === undefined ? '' : `: ${title}`}</a
        >`,
    )}
  </nav>`;
}
