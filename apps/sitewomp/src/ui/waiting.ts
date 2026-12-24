import { html } from 'hono/html';

import type { Html } from './layout.ts';

/** Says that SiteWomp is busy. The script src/client/waiting.ts looks for it to know when that ends. */
export function waiting(message: string): Html {
  return html`<p class="flex items-center gap-3" role="status" data-waiting="true">
    <span
      class="border-primary h-6 w-6 shrink-0 animate-spin rounded-full border-3 border-t-transparent"
      aria-hidden="true"
    ></span>
    ${message}
  </p>`;
}
