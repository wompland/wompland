import { html } from 'hono/html';

import type { List, ListedInclude } from '../db/lists.ts';
import { pageLayout, type Html } from './layout.ts';
import { titleField, type TitleForm } from './title-field.ts';

export function editIncludePage(
  list: List,
  { id, url }: ListedInclude,
  { title, error }: TitleForm,
): Html {
  return pageLayout(
    { title: 'Edit included list' },
    html`<h1 class="text-h2 md:text-h1 mb-2 font-bold tracking-tight">Edit included list</h1>
      <p class="text-small mb-6 font-mono">${url}</p>
      <form
        class="flex flex-col gap-5"
        method="post"
        action="/lists/${list.id}/includes/${id}/edit"
      >
        ${titleField({
          label: 'Title',
          hint: `The included list’s name in “${list.title}”. The list itself does not change.`,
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
