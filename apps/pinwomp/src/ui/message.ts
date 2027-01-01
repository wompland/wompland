import { html } from 'hono/html';

import { pageLayout, type Html } from './layout.ts';

/** A page that only says something, such as that there is no such page. */
export function messagePage(title: string, message: string): Html {
  return pageLayout(
    { title },
    html`<h1 class="text-h2 md:text-h1 mb-4 font-bold tracking-tight">${title}</h1>
      <p class="mb-6">${message}</p>
      <p><a class="link link-primary" href="/pins">Your pins</a></p>`,
  );
}
