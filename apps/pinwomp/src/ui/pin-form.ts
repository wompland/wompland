import { html } from 'hono/html';

import type { PinFormValues } from '../pin-form.ts';
import { PIN_LIMITS, shelfOf, type Pin, type PinErrors, type Shelf } from '../pin.ts';
import { formField } from './form-field.ts';
import { assetUrl, pageLayout, type Html } from './layout.ts';
import { knownTagsList, tagField } from './tag-field.ts';

export interface PinFormProps {
  shelf: Shelf;
  values: PinFormValues;
  errors: PinErrors;
  /** The pin that already has the address. */
  existing?: Pin;
  /** Tags to suggest. */
  knownTags: string[];
}

interface FormTarget {
  title: string;
  action: string;
  submit: string;
  cancel: string;
  /** The pin that the form changes. */
  id?: string;
}

export const newPinPage = (props: PinFormProps): Html =>
  formPage(props, {
    title: 'Add pin',
    action: `/${props.shelf}`,
    submit: 'Save pin',
    cancel: `/${props.shelf}`,
  });

/** `listQuery` says what the list showed that the person goes back to. */
export const editPinPage = (props: PinFormProps, id: string, listQuery: string): Html =>
  formPage(props, {
    title: 'Edit pin',
    action: `/${props.shelf}/${id}/edit${listQuery}`,
    submit: 'Save',
    cancel: `/${props.shelf}${listQuery}`,
    id,
  });

function formPage(props: PinFormProps, target: FormTarget): Html {
  const { values, errors, existing } = props;
  return pageLayout(
    {
      title: target.title,
      section: props.shelf,
      head: html`<script type="module" src="${assetUrl('pin-form.js')}"></script>`,
    },
    html`<h1 class="text-h2 md:text-h1 mb-6 font-bold tracking-tight">${target.title}</h1>
      <form
        class="flex flex-col gap-5"
        method="post"
        action="${target.action}"
        data-pin-form="${target.id ?? ''}"
      >
        ${urlField(values, errors, existing)} ${titleField(values, errors)}
        ${descriptionField(values, errors)}
        ${tagField({
          name: 'tags',
          label: 'Tags',
          hint: 'Optional. Put commas between them. A tag can have spaces.',
          value: values.tags,
          error: errors.tags,
        })}
        ${checkbox('readLater', 'Read later', values.readLater)}
        ${checkbox('isPrivate', 'Private, so it shows only on the Private page', values.isPrivate)}
        <div class="flex gap-2">
          <button class="btn btn-primary" type="submit">${target.submit}</button>
          <a class="btn btn-ghost" href="${target.cancel}">Cancel</a>
        </div>
      </form>
      ${knownTagsList(props.knownTags)}`,
  );
}

function urlField({ url }: PinFormValues, errors: PinErrors, existing: Pin | undefined): Html {
  return html`<div class="flex flex-col gap-2">
    ${formField({
      name: 'url',
      label: 'Address',
      hint: 'The page to save.',
      error: errors.url,
      control: (attributes) =>
        html`<input
          class="input border-base-content aria-invalid:border-error w-full"
          type="url"
          value="${url}"
          maxlength="${PIN_LIMITS.url}"
          autocomplete="off"
          required
          ${attributes}
        />`,
    })}
    <div class="flex flex-wrap items-center gap-4">
      <button
        class="btn btn-sm btn-outline text-small border-base-content"
        type="button"
        data-read-page
        hidden
      >
        Get title and description from the page
      </button>
      <p class="text-small" role="status" data-read-status></p>
    </div>
    <p class="text-small" role="status" data-known-pin>
      ${
        existing === undefined
          ? ''
          : html`<a class="link link-primary" href="/${shelfOf(existing)}/${existing.id}/edit"
              >Edit the pin you have</a
            >`
      }
    </p>
  </div>`;
}

const titleField = ({ title }: PinFormValues, errors: PinErrors): Html =>
  formField({
    name: 'title',
    label: 'Title',
    hint: `At most ${PIN_LIMITS.title} characters.`,
    error: errors.title,
    control: (attributes) =>
      html`<input
        class="input border-base-content aria-invalid:border-error w-full"
        value="${title}"
        maxlength="${PIN_LIMITS.title}"
        autocomplete="off"
        required
        ${attributes}
      />`,
  });

const descriptionField = ({ description }: PinFormValues, errors: PinErrors): Html =>
  formField({
    name: 'description',
    label: 'Description',
    hint: `Optional. At most ${PIN_LIMITS.description} characters.`,
    error: errors.description,
    control: (attributes) =>
      html`<textarea
        class="textarea border-base-content aria-invalid:border-error w-full"
        rows="4"
        maxlength="${PIN_LIMITS.description}"
        ${attributes}
      >
${description}</textarea>`,
  });

const checkbox = (name: string, label: string, isChecked: boolean): Html =>
  html`<label class="flex items-start gap-3">
    <input
      class="checkbox border-base-content mt-0.5"
      type="checkbox"
      name="${name}"
      ${isChecked ? 'checked' : ''}
    />
    ${label}
  </label>`;

export function deletePinPage(pin: Pin, listQuery: string): Html {
  const shelf = shelfOf(pin);
  return pageLayout(
    { title: 'Delete pin', section: shelf },
    html`<h1 class="text-h2 md:text-h1 mb-4 font-bold tracking-tight">Delete this pin?</h1>
      <p class="font-bold">${pin.title}</p>
      <p class="text-small mb-4 text-(--muted)">${pin.url}</p>
      <p class="mb-6">You cannot undo this.</p>
      <form class="flex gap-2" method="post" action="/${shelf}/${pin.id}/delete${listQuery}">
        <button class="btn btn-error" type="submit">Delete pin</button>
        <a class="btn btn-ghost" href="/${shelf}${listQuery}">Cancel</a>
      </form>`,
  );
}
