import { html } from 'hono/html';

import { LIST_FIELD_LIMITS, type ListForm, type ListFormErrors } from '../list-draft.ts';
import { formField } from './form-field.ts';
import { pageLayout, type Html } from './layout.ts';

export interface ListFormProps {
  values: ListForm;
  errors: ListFormErrors;
}

export function newListPage(props: ListFormProps): Html {
  return pageLayout(
    { title: 'New list' },
    html`<h1 class="text-h2 md:text-h1 mb-6 font-bold tracking-tight">New list</h1>
      ${listForm(props, { action: '/lists', submit: 'Create list', cancel: '/' })}`,
  );
}

export function editListPage(props: ListFormProps, id: string): Html {
  const action = `/lists/${id}`;
  return pageLayout(
    { title: 'Edit list' },
    html`<h1 class="text-h2 md:text-h1 mb-6 font-bold tracking-tight">Edit list</h1>
      ${listForm(props, { action, submit: 'Save', cancel: action })}`,
  );
}

interface FormTargets {
  action: string;
  submit: string;
  cancel: string;
}

function listForm(
  { values, errors }: ListFormProps,
  { action, submit, cancel }: FormTargets,
): Html {
  return html`<form class="flex flex-col gap-5" method="post" action="${action}">
    ${formField({
      name: 'title',
      label: 'Title',
      hint: 'Feed readers show this as the list’s name.',
      error: errors.title,
      control: (attributes) =>
        html`<input
          class="input aria-invalid:border-error w-full"
          value="${values.title}"
          maxlength="${LIST_FIELD_LIMITS.title}"
          autocomplete="off"
          required
          ${attributes}
        />`,
    })}
    ${formField({
      name: 'slug',
      label: 'Slug',
      hint: 'The end of the list’s address: lowercase letters, digits and dashes. Leave it empty to make one from the title. If you change it later, the old address stops working. Anyone with the address can read the list, unless you make it private on its page.',
      error: errors.slug,
      control: (attributes) =>
        html`<input
          class="input aria-invalid:border-error w-full font-mono"
          value="${values.slug}"
          maxlength="${LIST_FIELD_LIMITS.slug}"
          autocapitalize="none"
          autocomplete="off"
          spellcheck="false"
          ${attributes}
        />`,
    })}
    <div class="flex gap-2">
      <button class="btn btn-primary" type="submit">${submit}</button>
      <a class="btn btn-ghost" href="${cancel}">Cancel</a>
    </div>
  </form>`;
}
