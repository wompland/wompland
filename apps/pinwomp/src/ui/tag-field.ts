import { formField } from '@wompland/pages';
import { html } from 'hono/html';

import type { Html } from './layout.ts';

/** The id of the list of tags that a tag field suggests from. */
export const KNOWN_TAGS = 'known-tags';

/** The tags that fields on the page suggest. */
export const knownTagsList = (tags: string[]): Html =>
  html`<datalist id="${KNOWN_TAGS}">
    ${tags.map((tag) => html`<option value="${tag}"></option>`)}
  </datalist>`;

export interface TagFieldProps {
  name: string;
  label: string;
  hint: string;
  value: string;
  error?: string | undefined;
}

/** Takes several tags. The script src/client/tag-field.ts suggests some for the one being typed. */
export const tagField = ({ value, ...field }: TagFieldProps): Html =>
  formField({
    ...field,
    control: (attributes) =>
      html`<div class="relative">
        <input
          class="input w-full"
          value="${value}"
          autocapitalize="none"
          autocomplete="off"
          data-tags="${KNOWN_TAGS}"
          ${attributes}
        />
      </div>`,
  });
