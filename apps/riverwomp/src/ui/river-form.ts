import { html } from 'hono/html';

import type { RiverField, RiverForm, RiverFormErrors } from '../river-draft.ts';
import { pageLayout, type Html } from './layout.ts';

export interface RiverFormProps {
  values: RiverForm;
  errors: RiverFormErrors;
  /** Whether the list is the person's own private one, so that the river cannot be public. */
  hasPrivateList?: boolean;
}

/** The OPML lists on another womp that the person could add with one click: those they do not follow yet. */
export type ListOffer =
  { kind: 'unreachable'; womp: string } | { kind: 'lists'; womp: string; lists: RiverForm[] };

export function newRiverPage(props: RiverFormProps, offers: ListOffer[]): Html {
  return pageLayout(
    { title: 'Add a river' },
    html`<h1 class="text-h2 md:text-h1 mb-6 font-bold tracking-tight">Add a river</h1>
      ${offers.map(offerSection)} ${riverForm(props, '/rivers', 'Add river')}`,
  );
}

function offerSection(offer: ListOffer): Html {
  return html`<section class="border-base-content mb-8 border-2 p-4">
    <h2 class="text-h3 mb-2 font-bold">Your ${offer.womp} lists</h2>
    ${offer.kind === 'lists' ? offeredLists(offer.lists) : html`<p>Could not reach ${offer.womp}.</p>`}
  </section>`;
}

function offeredLists(lists: RiverForm[]): Html {
  if (lists.length === 0) return html`<p>There are none you don’t follow already.</p>`;
  return html`<ul class="divide-base-300 divide-y-2">
    ${lists.map(
      (list) =>
        html`<li class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
          <div class="min-w-0 flex-1 basis-56">
            <p class="font-semibold">
              ${list.title}${list.isPrivate ? html` <span class="font-normal">(private)</span>` : ''}
            </p>
            <p class="text-label font-mono text-(--muted)">${list.url}</p>
          </div>
          <form method="post" action="/rivers">
            <input type="hidden" name="url" value="${list.url}" />
            <input type="hidden" name="slug" value="${list.slug}" />
            <input type="hidden" name="title" value="${list.title}" />
            ${list.isPrivate ? html`<input type="hidden" name="visibility" value="private" />` : ''}
            <button class="btn btn-sm btn-primary" type="submit" aria-label="Add ${list.title}">
              Add
            </button>
          </form>
        </li>`,
    )}
  </ul>`;
}

export function editRiverPage(props: RiverFormProps, id: string): Html {
  return pageLayout(
    { title: 'Edit river' },
    html`<h1 class="text-h2 md:text-h1 mb-6 font-bold tracking-tight">Edit river</h1>
      ${riverForm(props, `/rivers/${id}`, 'Save')}`,
  );
}

interface FieldText {
  name: RiverField;
  label: string;
  hint: string;
}

function riverForm(
  { values, errors, hasPrivateList = false }: RiverFormProps,
  action: string,
  submit: string,
): Html {
  const firstInvalid = Object.keys(errors)[0];
  const field = (text: FieldText, control: (attributes: Html) => Html) =>
    formField(text, errors[text.name], text.name === firstInvalid, control);
  return html`<form class="flex flex-col gap-5" method="post" action="${action}">
    ${field(
      {
        name: 'url',
        label: 'OPML list',
        hint: 'The address of the list, such as https://example.com/blogroll.opml. Anyone who can see the river can see it.',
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
    ${visibilityChoice(values.isPrivate, hasPrivateList)}
    <div class="flex gap-2">
      <button class="btn btn-primary" type="submit">${submit}</button>
      <a class="btn btn-ghost" href="/">Cancel</a>
    </div>
  </form>`;
}

function visibilityChoice(isPrivate: boolean, hasPrivateList: boolean): Html {
  const option = (value: string, label: string, hint: string, checked: boolean) =>
    html`<div class="flex gap-3">
      <input
        class="radio mt-0.5"
        type="radio"
        id="visibility-${value}"
        name="visibility"
        value="${value}"
        aria-describedby="visibility-${value}-hint"
        ${checked ? html`checked` : ''} ${value === 'public' && hasPrivateList ? html`disabled` : ''}
      />
      <div>
        <label class="font-semibold" for="visibility-${value}">${label}</label>
        <p class="text-label text-(--muted)" id="visibility-${value}-hint">${hint}</p>
      </div>
    </div>`;
  return html`<fieldset class="flex flex-col gap-2">
    <legend class="caps-label mb-1">Who can see it</legend>
    ${option(
      'public',
      'Public',
      hasPrivateList
        ? 'The list is private in OpmlWomp, so only you can see a river of it. To choose this, first make the list public there.'
        : 'Anyone can see the river, its list and its feeds. It is on your public page.',
      !isPrivate,
    )}
    ${option(
      'private',
      'Private',
      'Only you can see it, when you are signed in. If it was public before, or someone else’s public river has the same list, others may already know its feeds.',
      isPrivate,
    )}
  </fieldset>`;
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
