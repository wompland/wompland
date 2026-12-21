import { html } from 'hono/html';

import type { FolderChoice } from '../http/folder.ts';
import { folderPath } from '../river-path.ts';
import { assetUrl, type Html } from './layout.ts';

/**
 * Leads to the river at `path` with one folder or all of them. It opens and closes
 * without a script; src/client/folder-menu.ts also closes it as a menu usually does.
 * Nothing when there are no folders to choose from.
 */
export function folderMenu(path: string, { titles, chosen }: FolderChoice): Html | '' {
  if (titles.length === 0) return '';
  return html`<details class="group relative mb-6" data-folder-menu>
      <summary
        class="btn btn-outline border-base-content max-w-full flex-nowrap justify-between gap-3"
      >
        <span class="truncate">${chosen ?? 'All folders'}</span>
        <svg
          viewBox="0 0 12 8"
          class="h-2 w-3 shrink-0 fill-none stroke-current stroke-2 group-open:rotate-180"
          aria-hidden="true"
        >
          <path d="m1 1 5 5 5-5" />
        </svg>
      </summary>
      <nav
        aria-label="Folders"
        class="border-base-content bg-base-100 absolute z-10 mt-1 max-h-[60vh] w-96 max-w-full overflow-y-auto border-2"
      >
        <ul>
          ${folderLink('All folders', path, chosen === undefined)}
          ${titles.map((title) => folderLink(title, folderPath(path, title), title === chosen))}
        </ul>
      </nav>
    </details>
    <script type="module" src="${assetUrl('folder-menu.js')}"></script>`;
}

function folderLink(title: string, href: string, current: boolean): Html {
  const style = 'hover:bg-base-200 block px-4 py-2.5 -outline-offset-2';
  return current
    ? html`<li>
        <a class="${style} bg-base-200 font-bold" href="${href}" aria-current="page">${title}</a>
      </li>`
    : html`<li><a class="${style}" href="${href}">${title}</a></li>`;
}
