import { html } from 'hono/html';

import type { Html } from './layout.ts';

export interface FieldProps {
  id: string;
  label: string;
  value: string;
  hint: string;
  error: string | undefined;
}

export function field({ id, label, value, hint, error }: FieldProps): Html {
  return html`<div class="mb-5 flex flex-col gap-1">
    <label class="caps-label" for="${id}">${label}</label>
    <input
      class="input aria-invalid:border-error w-full"
      id="${id}"
      name="${id}"
      value="${value}"
      autocomplete="off"
      autocapitalize="none"
      spellcheck="false"
      required
      aria-describedby="${id}-hint"
      ${error === undefined ? '' : html`aria-invalid="true"`}
    />
    <p
      id="${id}-hint"
      class="${error === undefined ? 'text-label text-(--muted)' : 'text-small text-error'}"
    >
      ${error ?? hint}
    </p>
  </div>`;
}
