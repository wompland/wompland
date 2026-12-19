import { html } from 'hono/html';

import type { List, ListedFeed } from '../db/lists.ts';
import { MAX_TITLE_LENGTH } from '../subscription.ts';
import { formField } from './form-field.ts';
import { pageLayout, type Html } from './layout.ts';

export function renameFeedPage(list: List, feed: ListedFeed, error?: string): Html {
  return pageLayout(
    { title: 'Rename feed' },
    html`<h1 class="text-h2 md:text-h1 mb-2 font-bold tracking-tight">Rename feed</h1>
      <p class="text-small mb-6 font-mono">${feed.feedUrl}</p>
      <form
        class="flex flex-col gap-5"
        method="post"
        action="/lists/${list.id}/feeds/${feed.id}/rename"
      >
        ${formField({
          name: 'title',
          label: 'Title',
          hint: `The feed’s name in “${list.title}”. The feed itself does not change.`,
          error,
          control: (attributes) =>
            html`<input
              class="input aria-invalid:border-error w-full"
              value="${feed.title}"
              maxlength="${MAX_TITLE_LENGTH}"
              autocomplete="off"
              required
              ${attributes}
            />`,
        })}
        <div class="flex gap-2">
          <button class="btn btn-primary" type="submit">Save</button>
          <a class="btn btn-ghost" href="/lists/${list.id}">Cancel</a>
        </div>
      </form>`,
  );
}
