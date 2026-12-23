import { html } from 'hono/html';

import type { Html } from './layout.ts';

/** What a button or link does, as a drawing beside its name. */
const PATHS = {
  menu: 'M4 6h16M4 12h16M4 18h16',
  star: 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z',
  original: 'M13 5h6v6M19 5l-8 8M16 14v5H5V8h5',
  allRead: 'M2.5 12.5l4 4 8-9M11.5 14.5l2 2 8-9',
  newestFirst: 'M7 4v16M3 16l4 4 4-4M14 6h7M14 12h5M14 18h3',
  oldestFirst: 'M7 4v16M3 16l4 4 4-4M14 6h3M14 12h5M14 18h7',
  refresh: 'M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7',
  folder: 'M9 5l7 7-7 7',
  posts: 'M4 5h16v14H4zM4 13h5l1.5 2.5h3L15 13h5',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4h4V5zM6 15v4h4v-4z',
  keyboard: 'M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M8 14h8',
};

export function symbol(name: keyof typeof PATHS): Html {
  return html`<svg class="symbol" viewBox="0 0 24 24" aria-hidden="true">
    <path d="${PATHS[name]}" />
  </svg>`;
}
