import { html } from 'hono/html';

import type { RiverField, RiverForm, RiverFormErrors } from '../river-draft.ts';
import { managementLayout, type Html } from './layout.ts';

export interface RiverFormProps {
  values: RiverForm;
  errors: RiverFormErrors;
}

export function newRiverPage(props: RiverFormProps): Html {
  return managementLayout(
    'Add a river',
    html`<h1 class="text-h2 md:text-h1 mb-6 font-bold tracking-tight">Add a river</h1>
      ${riverForm(props, '/rivers', 'Add river')}`,
  );
}

export function editRiverPage(props: RiverFormProps, id: string): Html {
  return managementLayout(
    'Edit river',
    html`<h1 class="text-h2 md:text-h1 mb-6 font-bold tracking-tight">Edit river</h1>
      ${riverForm(props, `/rivers/${id}`, 'Save')}`,
  );
}

interface FieldText {
  name: RiverField;
  label: string;
  hint: string;
}

function riverForm({ values, errors }: RiverFormProps, action: string, submit: string): Html {
  const firstInvalid = Object.keys(errors)[0];
  const field = (text: FieldText, control: (attributes: Html) => Html) =>
    formField(text, errors[text.name], text.name === firstInvalid, control);
  return html`<form class="flex flex-col gap-5" method="post" action="${action}">
    ${field(
      {
        name: 'url',
        label: 'OPML list',
        hint: 'The address of the list, such as https://example.com/blogroll.opml. Anyone can see it.',
      },
      (attributes) =>
        html`<input
          class="input aria-invalid:border-error w-full font-mono"
          type="url"
          value="${values.url}"
          autocomplete="off"
          required
          ${attributes}
        />`,
    )}
    ${field(
      {
        name: 'slug',
        label: 'Slug',
        hint: 'The end of the river’s address: lowercase letters, digits and dashes. Leave it empty to make one from the list’s address. If you change it later, the old address stops working.',
      },
      (attributes) =>
        html`<input
          class="input aria-invalid:border-error w-full font-mono"
          value="${values.slug}"
          autocapitalize="none"
          autocomplete="off"
          spellcheck="false"
          ${attributes}
        />`,
    )}
    ${field(
      { name: 'title', label: 'Title', hint: 'Leave it empty to use the list’s own title.' },
      (attributes) =>
        html`<input class="input aria-invalid:border-error w-full" value="${values.title}" ${attributes} />`,
    )}
    ${field(
      {
        name: 'description',
        label: 'Description',
        hint: 'Leave it empty to use the list’s own description, if it has one.',
      },
      (attributes) =>
        html`<textarea class="textarea aria-invalid:border-error w-full" rows="3" ${attributes}>
${values.description}</textarea
        >`,
    )}
    <div class="flex gap-2">
      <button class="btn btn-primary" type="submit">${submit}</button>
      <a class="btn btn-ghost" href="/">Cancel</a>
    </div>
  </form>`;
}

/** A labeled control with its hint and error. `control` puts the attributes given on the control itself. */
function formField(
  { name, label, hint }: FieldText,
  error: string | undefined,
  focused: boolean,
  control: (attributes: Html) => Html,
): Html {
  const describedBy = error === undefined ? `${name}-hint` : `${name}-error ${name}-hint`;
  const attributes = html`id="${name}" name="${name}" aria-describedby="${describedBy}"
  ${error === undefined ? '' : html`aria-invalid="true"`} ${focused ? html`autofocus` : ''}`;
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
