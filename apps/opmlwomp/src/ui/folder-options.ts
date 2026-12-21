import { html } from 'hono/html';

import type { ListedFolder } from '../db/lists.ts';
import type { Html } from './layout.ts';

/** The choices in a folder select. */
export function folderOptions(folders: ListedFolder[], chosenId: string | undefined): Html {
  return html`<option value="">No folder</option>
    ${folders.map(
      ({ id, title }) =>
        html`<option value="${id}" ${id === chosenId ? 'selected' : ''}>${title}</option>`,
    )}`;
}
