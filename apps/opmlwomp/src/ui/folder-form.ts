import { html } from 'hono/html';

import type { List, ListedFolder } from '../db/lists.ts';
import { pageLayout, type Html } from './layout.ts';
import { titleField, type TitleForm } from './title-field.ts';

export function newFolderForm(list: List, { title, error }: TitleForm): Html {
  return html`<form
    class="border-base-content mt-10 flex flex-col gap-4 border-2 p-4"
    method="post"
    action="/lists/${list.id}/folders"
  >
    ${titleField({
      label: 'New folder',
      hint: 'Feed readers that know folders, such as FreshRSS, show its feeds together.',
      value: title,
      error,
    })}
    <button class="btn btn-outline border-base-content self-start" type="submit">
      Create folder
    </button>
  </form>`;
}

export function editFolderPage(
  list: List,
  folder: ListedFolder,
  { title, error }: TitleForm,
): Html {
  return pageLayout(
    { title: 'Edit folder' },
    html`<h1 class="text-h2 md:text-h1 mb-6 font-bold tracking-tight">Edit folder</h1>
      <form
        class="flex flex-col gap-5"
        method="post"
        action="/lists/${list.id}/folders/${folder.id}/edit"
      >
        ${titleField({
          label: 'Title',
          hint: `The folder’s name in “${list.title}”.`,
          value: title,
          error,
        })}
        <div class="flex gap-2">
          <button class="btn btn-primary" type="submit">Save</button>
          <a class="btn btn-ghost" href="/lists/${list.id}">Cancel</a>
        </div>
      </form>`,
  );
}

/** Asks before deleting. */
export function deleteFolderPage(list: List, { id, title, subscriptions }: ListedFolder): Html {
  const consequence =
    subscriptions.length === 0
      ? 'The folder has no feeds.'
      : `Its feeds stay in “${list.title}”, in no folder.`;
  return pageLayout(
    { title: 'Delete folder' },
    html`<h1 class="text-h2 md:text-h1 mb-4 font-bold tracking-tight">Delete ${title}?</h1>
      <p class="mb-6">${consequence}</p>
      <form class="flex gap-2" method="post" action="/lists/${list.id}/folders/${id}/delete">
        <button class="btn btn-error" type="submit">Delete folder</button>
        <a class="btn btn-ghost" href="/lists/${list.id}">Cancel</a>
      </form>`,
  );
}
