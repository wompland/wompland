import { html, raw } from 'hono/html';

import type { Html } from './layout.ts';

/** Drawn on a grid of 24, in lines of 2 with square ends. */
const PATHS = {
  note: 'M4 20h4L20 8l-4-4L4 16z M13 7l4 4',
  article: 'M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h5',
  photo: 'M3 5h18v14H3z M3 16l5-5 5 5 3-3 5 5 M15 9h2',
  bookmark: 'M10 14l4-4 M8 11l-3 3a3.5 3.5 0 0 0 5 5l3-3 M16 13l3-3a3.5 3.5 0 0 0-5-5l-3 3',
  reply: 'M9 5L4 10l5 5 M4 10h10a6 6 0 0 1 6 6v3',
  repost: 'M7 7h11v7 M15 11l3 3 3-3 M17 17H6v-7 M9 13l-3-3-3 3',
  like: 'M12 20L4 12a4.8 4.8 0 0 1 8-6 4.8 4.8 0 0 1 8 6z',
  rsvp: 'M4 6h16v14H4z M4 10h16 M8 3v4 M16 3v4 M9 15l2 2 4-4',
  posts: 'M4 6h16 M4 12h16 M4 18h10',
  pages: 'M6 3h8l4 4v14H6z M14 3v4h4',
  wiki: 'M4 5h7a1 1 0 0 1 1 1v14H4z M20 5h-7a1 1 0 0 0-1 1v14h8z',
  custom: 'M3 6h7l2 2h9v11H3z',
  media: 'M3 5h18v14H3z M3 16l5-5 5 5 3-3 5 5 M15 9h2',
  desk: 'M3 11l9-7 9 7 M6 9v11h12V9',
  settings: 'M4 7h9 M17 7h3 M13 5v4h4V5z M4 17h3 M11 17h9 M7 15v4h4v-4z',
  hosting: 'M4 4h16v7H4z M4 13h16v7H4z M8 7.5h1 M8 16.5h1',
  visit: 'M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6',
  plus: 'M12 5v14 M5 12h14',
  menu: 'M4 6h16 M4 12h16 M4 18h16',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z M15.5 15.5L21 21',
  back: 'M10 6l-6 6 6 6 M4 12h16',
};
export type IconName = keyof typeof PATHS;

export function icon(name: IconName, size = 'h-5 w-5'): Html {
  return html`<svg
    viewBox="0 0 24 24"
    class="${size} shrink-0 fill-none stroke-current stroke-2"
    aria-hidden="true"
  >
    ${raw(`<path d="${PATHS[name]}" />`)}
  </svg>`;
}
