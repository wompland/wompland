import { html } from 'hono/html';

import { MAX_TITLE_LENGTH } from '../subscription.ts';
import { formField, type FormFieldProps } from './form-field.ts';
import type { Html } from './layout.ts';

/** A title as the person typed it, and what is wrong with it. */
export interface TitleForm {
  title: string;
  error?: string | undefined;
}

export interface TitleFieldProps extends Pick<FormFieldProps, 'label' | 'hint' | 'error'> {
  value: string;
}

/** The title of a feed, a folder or an included list. */
export function titleField({ value, ...field }: TitleFieldProps): Html {
  return formField({
    ...field,
    name: 'title',
    control: (attributes) =>
      html`<input
        class="input aria-invalid:border-error w-full"
        value="${value}"
        maxlength="${MAX_TITLE_LENGTH}"
        autocomplete="off"
        required
        ${attributes}
      />`,
  });
}
