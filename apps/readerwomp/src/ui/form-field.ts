import { html } from 'hono/html';

import type { Html } from './layout.ts';

export interface FormFieldProps {
  name: string;
  label: string;
  hint: string;
  error?: string | undefined;
  /** Puts the attributes it is given on the control itself. */
  control: (attributes: Html) => Html;
}

/** A labeled control with its hint and error. */
export function formField({ name, label, hint, error, control }: FormFieldProps): Html {
  const describedBy = error === undefined ? `${name}-hint` : `${name}-error ${name}-hint`;
  const attributes = html`id="${name}" name="${name}" aria-describedby="${describedBy}"
  ${error === undefined ? '' : html`aria-invalid="true" autofocus`}`;
  return html`<div class="flex flex-col gap-1">
    <label class="caps-label" for="${name}">${label}</label>
    ${control(attributes)}
    ${
      error === undefined
        ? ''
        : html`<p class="text-small text-error font-semibold" id="${name}-error">${error}</p>`
    }
    <p class="text-label text-(--muted)" id="${name}-hint">${hint}</p>
  </div>`;
}
