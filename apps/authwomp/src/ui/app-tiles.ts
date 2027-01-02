import { html } from 'hono/html';
import type { MenuApp } from '../core/access.ts';
import type { Html } from './layout.ts';

/** The list items of a grid of apps, each with its logo or the first letter of its name. */
export function appTiles(apps: MenuApp[]): Html {
  return html`${apps.map(
    (app) =>
      html`<li>
        <a
          class="hover:bg-base-200 flex flex-col items-center gap-2 py-3 text-center text-small"
          href="${app.url}"
        >
          ${
            app.logo === undefined
              ? html`<span
                  class="bg-neutral text-neutral-content flex h-12 w-12 items-center justify-center text-h3 font-bold"
                  aria-hidden="true"
                  >${app.name.slice(0, 1).toUpperCase()}</span
                >`
              : html`<img class="h-12 w-12" src="${app.logo}" alt="" />`
          }
          <span class="max-w-full break-words">${app.name}</span>
        </a>
      </li>`,
  )}`;
}
