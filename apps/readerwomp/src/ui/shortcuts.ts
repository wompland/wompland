import { html } from 'hono/html';

import type { Html } from './layout.ts';

/** The keys that src/client/reader/shortcuts.ts listens for. */
const SHORTCUTS: [keys: string[], does: string][] = [
  [['j'], 'Open the next post'],
  [['k'], 'Open the previous post'],
  [['n'], 'Go to the next post without opening it'],
  [['p'], 'Go to the previous post without opening it'],
  [['o', 'Enter'], 'Open or close the post'],
  [['v'], 'Open the original in a new tab'],
  [['m'], 'Mark the post read or unread'],
  [['s'], 'Star the post, or take the star away'],
  [['r'], 'Refresh'],
  [['Shift+A'], 'Mark all read'],
  [['?'], 'Show this list'],
];

export function shortcutsDialog(): Html {
  return html`<dialog id="shortcuts" class="shortcuts" aria-labelledby="shortcuts-title">
    <h2 class="text-h3 mb-4 font-bold" id="shortcuts-title">Keyboard shortcuts</h2>
    <dl>
      ${SHORTCUTS.map(
        ([keys, does]) =>
          html`<div>
            <dt>${keys.map((key) => html`<kbd class="kbd">${key}</kbd> `)}</dt>
            <dd>${does}</dd>
          </div>`,
      )}
    </dl>
    <label class="shortcuts-switch">
      <input class="checkbox" type="checkbox" data-use-shortcuts checked /> Use these shortcuts
    </label>
    <form method="dialog"><button class="btn btn-primary">Close</button></form>
  </dialog>`;
}
