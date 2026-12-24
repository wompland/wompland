import { html } from 'hono/html';

import type { Html } from './layout.ts';

/** Something the person should know before the rest of the page. */
export function notice(message: Html | string): Html {
  return html`<div class="border-warning mb-6 border-2 border-l-8 p-4" role="status">
    ${message}
  </div>`;
}
