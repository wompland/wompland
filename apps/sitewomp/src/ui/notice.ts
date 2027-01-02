import { html } from 'hono/html';

import type { Html } from './layout.ts';

/** Something the person should know before the rest of the page. */
export function notice(message: Html | string): Html {
  return html`<div class="alert alert-warning mb-6" role="status">
    <div class="min-w-0">${message}</div>
  </div>`;
}
