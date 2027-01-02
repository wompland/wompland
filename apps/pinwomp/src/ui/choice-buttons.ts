import { html } from 'hono/html';

import type { Html } from './layout.ts';

export interface ChoiceButton {
  name: string;
  address: string;
  isCurrent: boolean;
}

/** Links in one joined row that say which pins count, with the current one filled. */
export const choiceButtons = (label: string, choices: ChoiceButton[]): Html =>
  html`<ul class="join" aria-label="${label}">
    ${choices.map(
      ({ name, address, isCurrent }) =>
        html`<li>
          <a
            class="btn btn-sm btn-outline join-item text-small border-base-content aria-[current]:bg-neutral aria-[current]:text-neutral-content"
            href="${address}"
            ${isCurrent ? html`aria-current="true"` : ''}
            >${name}</a
          >
        </li>`,
    )}
  </ul>`;
