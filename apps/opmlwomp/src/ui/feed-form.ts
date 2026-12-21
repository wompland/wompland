import { html } from 'hono/html';

import type { List, ListedFeed, ListedFolder } from '../db/lists.ts';
import { folderOptions } from './folder-options.ts';
import { formField } from './form-field.ts';
import { pageLayout, type Html } from './layout.ts';
import { titleField } from './title-field.ts';

export interface EditFeedProps {
  list: List;
  folders: ListedFolder[];
  feed: ListedFeed;
  error?: string;
}

export function editFeedPage({ list, folders, feed, error }: EditFeedProps): Html {
  return pageLayout(
    { title: 'Edit feed' },
    html`<h1 class="text-h2 md:text-h1 mb-2 font-bold tracking-tight">Edit feed</h1>
      <p class="text-small mb-6 font-mono">${feed.feedUrl}</p>
      <form
        class="flex flex-col gap-5"
        method="post"
        action="/lists/${list.id}/feeds/${feed.id}/edit"
      >
        ${titleField({
          label: 'Title',
          hint: `The feed’s name in “${list.title}”. The feed itself does not change.`,
          value: feed.title,
          error,
        })}
        ${formField({
          name: 'folder',
          label: 'Folder',
          hint: 'Make new folders on the list’s page.',
          control: (attributes) =>
            html`<select class="select w-full" ${attributes}>
              ${folderOptions(folders, feed.folderId)}
            </select>`,
        })}
        <div class="flex gap-2">
          <button class="btn btn-primary" type="submit">Save</button>
          <a class="btn btn-ghost" href="/lists/${list.id}">Cancel</a>
        </div>
      </form>`,
  );
}
