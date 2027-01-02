import { html } from 'hono/html';

import type { List, ListSummary } from '../db/lists.ts';
import { countContents } from './counts.ts';
import { pageLayout, type Html } from './layout.ts';

/** Every list of the signed-in person. */
export function ownListsPage(lists: ListSummary[]): Html {
  return pageLayout(
    { title: 'Your lists' },
    html`<div class="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 class="text-h2 md:text-h1 font-bold tracking-tight">Your lists</h1>
        <a class="btn btn-primary" href="/lists/new">New list</a>
      </div>
      ${lists.length === 0 ? emptyState() : listOfLists(lists)}`,
  );
}

function emptyState(): Html {
  return html`<div class="border-base-content flex flex-col gap-3 border-2 p-6">
    <h2 class="text-h3 font-bold">No lists yet</h2>
    <p>
      Create a list, then add feeds by pasting the address of any site, or import an OPML file you
      already have. The list gets its own address for a feed reader to follow.
    </p>
  </div>`;
}

function listOfLists(lists: ListSummary[]): Html {
  return html`<ul class="border-base-content divide-base-content divide-y-2 border-y-2">
    ${lists.map(
      (list) =>
        html`<li class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-4">
          <h2 class="text-h3 min-w-0 font-bold">
            <a class="link link-primary" href="/lists/${list.id}">${list.title}</a>
          </h2>
          <p class="text-small text-(--muted)">${summaryLine(list)}</p>
        </li>`,
    )}
  </ul>`;
}

function summaryLine({ isPrivate, feedCount, includeCount }: ListSummary): string {
  const contents = countContents(feedCount, includeCount);
  return isPrivate ? `Private · ${contents}` : contents;
}

/** Asks before deleting. */
export function deleteListPage(list: List, address: string): Html {
  return pageLayout(
    { title: 'Delete list' },
    html`<h1 class="text-h2 md:text-h1 mb-4 font-bold tracking-tight">Delete ${list.title}?</h1>
      <p class="mb-6">
        The list and its feeds are gone for good, and its address
        <span class="font-mono">${address}</span> stops working.
      </p>
      <form class="flex gap-2" method="post" action="/lists/${list.id}/delete">
        <button class="btn btn-error" type="submit">Delete list</button>
        <a class="btn btn-ghost" href="/lists/${list.id}">Cancel</a>
      </form>`,
  );
}

/** A page that says one thing, such as an error. */
export function messagePage(title: string, message: string): Html {
  return pageLayout(
    { title },
    html`<h1 class="text-h2 md:text-h1 mb-4 font-bold tracking-tight">${title}</h1>
      <p class="mb-6">${message}</p>
      <a class="btn btn-primary" href="/">Your lists</a>`,
  );
}
