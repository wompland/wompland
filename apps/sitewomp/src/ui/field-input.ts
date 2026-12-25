import { html } from 'hono/html';

import { ON, type Field } from '../content/fields.ts';
import { labelOf } from './admin.ts';
import type { Html } from './layout.ts';

export interface FieldInputProps {
  field: Field;
  value: string;
  /** Whether there is a list of values that other entries have. */
  hasKnown?: boolean;
}

/** A field of the front matter in a form, by its type. */
export function fieldInput({ field, value, hasKnown = false }: FieldInputProps): Html {
  const { name, type, hint, label = labelOf(name) } = field;
  const id = `field-${name}`;
  const described = hint === undefined ? '' : html`aria-describedby="${id}-hint"`;
  const note =
    hint === undefined
      ? ''
      : html`<p id="${id}-hint" class="text-small text-(--muted)">${hint}</p>`;
  if (type === 'switch') {
    return html`<div class="mb-5">
      <input type="hidden" name="${id}" value="" />
      <label class="flex items-start gap-3">
        <input
          class="checkbox checkbox-sm mt-1"
          type="checkbox"
          name="${id}"
          value="${ON}"
          ${value === ON ? 'checked' : ''}
          ${described}
        />
        <span>${label}</span>
      </label>
      ${note}
    </div>`;
  }
  return html`<div class="mb-5 flex flex-col gap-1">
    <label class="caps-label" for="${id}">${label}</label>
    ${input(field, id, value, html`${described} ${hasKnown ? html`data-known="known-${name}"` : ''}`)}
    ${note}
  </div>`;
}

function input(
  { type, options = [], whenEmpty = '' }: Field,
  id: string,
  value: string,
  more: Html,
): Html {
  switch (type) {
    case 'long-text':
    case 'lines':
      return html`<textarea
        class="textarea field-sizing-content w-full"
        id="${id}"
        name="${id}"
        ${more}
      >
${value}</textarea>`;
    case 'choice': {
      // The file can have something that is no option any more.
      const all = value === '' || options.includes(value) ? options : [value, ...options];
      return html`<select class="select w-full" id="${id}" name="${id}" ${more}>
        <option value="">${whenEmpty}</option>
        ${all.map(
          (option) =>
            html`<option value="${option}" ${option === value ? 'selected' : ''}>
              ${labelOf(option)}
            </option>`,
        )}
      </select>`;
    }
    case 'picture':
      return html`<div class="flex items-center gap-3" data-row>
        <img
          class="bg-base-200 h-16 w-16 shrink-0 object-cover"
          alt=""
          data-picture-of="${id}"
          ${value === '' ? 'hidden' : ''}
        />
        <input class="input min-w-0 flex-1" id="${id}" name="${id}" value="${value}" ${more} />
        <button class="btn btn-sm btn-outline border-base-content" type="button" data-choose hidden>
          Choose
        </button>
      </div>`;
    default: {
      const isDate = type === 'date' || type === 'date-time';
      const kind = { date: 'date', 'date-time': 'datetime-local' };
      return html`<input
        class="input w-full"
        type="${isDate ? kind[type] : 'text'}"
        id="${id}"
        name="${id}"
        value="${value}"
        ${type === 'tags' ? html`data-tags placeholder="With commas between them"` : ''}
        ${more}
      />`;
    }
  }
}
