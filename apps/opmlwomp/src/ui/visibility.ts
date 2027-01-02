import { html } from 'hono/html';

import type { List } from '../db/lists.ts';
import type { SharingWomp } from '../sharing.ts';
import { pageLayout, type Html } from './layout.ts';

/** Who can read the list, and the ways to change that. */
export function visibilitySection({
  list,
  womps,
  readers,
}: {
  list: List;
  womps: SharingWomp[];
  readers: SharingWomp[];
}): Html {
  return html`<section
    class="border-base-content mb-8 flex flex-col gap-4 border-2 p-4"
    aria-labelledby="visibility"
  >
    <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div class="min-w-0 flex-1 basis-64">
        <h2 class="font-bold" id="visibility">${list.isPrivate ? 'Private' : 'Public'}</h2>
        <p class="text-small">${meaningOf(list, womps)}</p>
      </div>
      <a
        class="btn btn-sm btn-outline border-base-content"
        href="/lists/${list.id}/${list.isPrivate ? 'public' : 'private'}"
        >${list.isPrivate ? 'Make public' : 'Make private'}</a
      >
    </div>
    ${list.isPrivate && womps.length > 0 ? sharing(list, womps, readers) : ''}
  </section>`;
}

function meaningOf({ isPrivate }: List, womps: SharingWomp[]): string {
  if (!isPrivate) return 'Anyone with the address can read this list.';
  return womps.length === 0
    ? 'Only you can read this list. For anyone else, there is nothing at its address.'
    : 'Only you and the apps you choose can read this list. For anyone else, there is nothing at its address.';
}

function sharing(list: List, womps: SharingWomp[], readers: SharingWomp[]): Html {
  return html`<div>
    <h3 class="caps-label mb-1">Apps</h3>
    <ul class="border-base-content divide-base-300 divide-y-2 border-y-2">
      ${womps.map((womp) => wompRow(list, womp, readers.includes(womp)))}
    </ul>
  </div>`;
}

function wompRow(list: List, { name, url }: SharingWomp, isReader: boolean): Html {
  return html`<li class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
    <p>
      <span class="font-semibold">${name}</span>
      <span class="text-small text-(--muted)"
        >${isReader ? 'can read this list' : 'cannot read this list'}</span
      >
    </p>
    <form
      class="ml-auto"
      method="post"
      action="/lists/${list.id}/${isReader ? 'stop-sharing' : 'share'}"
    >
      <input type="hidden" name="womp" value="${url}" />
      <button class="link text-small py-1" type="submit">
        ${isReader ? `Stop ${name}` : `Let ${name} read it`}
      </button>
    </form>
  </li>`;
}

interface VisibilityChange {
  list: List;
  /** Where the list is published. */
  address: string;
  readers: SharingWomp[];
}

/** Asks before hiding a list that others may have read. */
export function makePrivatePage({ list, address, readers }: VisibilityChange): Html {
  const names = readers.map(({ name }) => name).join(', ');
  return confirmPage(
    list,
    { title: `Make ${list.title} private?`, submit: 'Make private', target: 'private' },
    html`<p class="mb-4">
        The list disappears from <span class="font-mono">${address}</span> for everyone but
        you${names === '' ? '' : ` and ${names}, which you let read it`}. Feed readers that follow
        it there get no more changes.
      </p>
      <div class="alert alert-warning mb-4" role="status">
        <div>
          <strong>Copies may already exist elsewhere.</strong> Feed readers, search engines and
          people who read the list can keep what they have, and a river made from it can go on
          showing its feeds. OpmlWomp cannot take those back.
        </div>
      </div>
      <p class="mb-6">
        A public list of yours that includes this one goes on showing its title and address.
      </p>`,
  );
}

export function makePublicPage({ list, address }: VisibilityChange): Html {
  return confirmPage(
    list,
    { title: `Make ${list.title} public?`, submit: 'Make public', target: 'public' },
    html`<p class="mb-6">
      Anyone with the address <span class="font-mono">${address}</span> can then read the list and
      every feed in it. Its changes are announced on a public server, where others can find the
      address.
    </p>`,
  );
}

function confirmPage(
  { id }: List,
  { title, submit, target }: { title: string; submit: string; target: 'private' | 'public' },
  explanation: Html,
): Html {
  return pageLayout(
    { title: submit },
    html`<h1 class="text-h2 md:text-h1 mb-4 font-bold tracking-tight">${title}</h1>
      ${explanation}
      <form class="flex gap-2" method="post" action="/lists/${id}/${target}">
        <button class="btn btn-primary" type="submit">${submit}</button>
        <a class="btn btn-ghost" href="/lists/${id}">Cancel</a>
      </form>`,
  );
}
