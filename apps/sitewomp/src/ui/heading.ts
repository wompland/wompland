import { html } from 'hono/html';

import type { Html } from './layout.ts';

export function pageHeading(text: string): Html {
  return html`<h1 class="text-h2 md:text-h1 mb-6 font-bold tracking-tight">${text}</h1>`;
}
