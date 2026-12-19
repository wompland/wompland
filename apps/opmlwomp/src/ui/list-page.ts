import { html } from 'hono/html';

import type { List, ListedFeed } from '../db/lists.ts';
import type { FoundFeed } from '../discover/discover.ts';
import { countFeeds } from './count-feeds.ts';
import { formField } from './form-field.ts';
import { assetUrl, pageLayout, type Html } from './layout.ts';

export interface ShownList {
  list: List;
  /** Where the list is published. */
  address: string;
  feeds: ListedFeed[];
}

/** What came of the person's last step on the page. */
export interface ListPageState {
  /** How many feeds it added. */
  added?: number | undefined;
  /** The address they typed, to show it again. */
  typed?: string;
  /** Why it could not be added. */
  addError?: string;
  /** The feeds found there, for them to choose from. */
  found?: FoundFeed[];
  importError?: string;
}

export function listPage({ list, address, feeds }: ShownList, state: ListPageState): Html {
  return pageLayout(
    {
      title: list.title,
      head: html`<script type="module" src="${assetUrl('list-page.js')}"></script>`,
    },
    html`<a class="link text-small" href="/">Your lists</a>
      <div class="mt-2 mb-2 flex flex-wrap items-start justify-between gap-4">
        <h1 class="text-h2 md:text-h1 min-w-0 font-bold tracking-tight">${list.title}</h1>
        <div class="flex gap-2">
          <a class="btn btn-sm btn-outline border-base-content" href="/lists/${list.id}/edit"
            >Edit</a
          >
          <a class="btn btn-sm btn-outline btn-error" href="/lists/${list.id}/delete">Delete</a>
        </div>
      </div>
      ${publishedAddress(address)} ${addedNotice(state.added)} ${addForm(list, state)}
      ${state.found === undefined ? '' : chooseDialog(list, feeds, state.found)}
      <h2 class="text-h3 mt-10 mb-4 font-bold">
        ${feeds.length === 0 ? 'No feeds yet' : countFeeds(feeds.length)}
      </h2>
      ${feeds.length === 0 ? '' : feedList(list, feeds)} ${importForm(list, state.importError)}`,
  );
}

function publishedAddress(address: string): Html {
  return html`<p class="text-small mb-8 flex flex-wrap items-center gap-x-4 gap-y-2">
    <a class="link min-w-0 font-mono" href="${address}">${address}</a>
    <button
      class="btn btn-sm btn-outline border-base-content"
      type="button"
      data-copy="${address}"
      aria-live="polite"
      hidden
    >
      Copy address
    </button>
  </p>`;
}

function addedNotice(added: number | undefined): Html {
  if (added === undefined) return html``;
  const message =
    added === 0 ? 'Nothing to add. The list already has it.' : `Added ${countFeeds(added)}.`;
  return html`<p class="border-base-content bg-base-200 mb-6 border-2 px-4 py-3" role="status">
    ${message}
  </p>`;
}

function addForm(list: List, { typed = '', addError }: ListPageState): Html {
  return html`<form method="post" action="/lists/${list.id}/find" data-progress="Looking…">
    ${formField({
      name: 'address',
      label: 'Add a feed',
      hint: 'The address of a feed, a site, or a YouTube channel, video or playlist.',
      error: addError,
      control: (attributes) =>
        html`<div class="flex flex-wrap gap-2">
          <input
            class="input aria-invalid:border-error min-w-0 flex-1 basis-64 font-mono"
            type="text"
            inputmode="url"
            value="${typed}"
            placeholder="example.com"
            autocapitalize="none"
            autocomplete="off"
            spellcheck="false"
            required
            ${attributes}
          />
          <button class="btn btn-primary" type="submit">Add feed</button>
        </div>`,
    })}
  </form>`;
}

/**
 * The choice between several feeds. It arrives open, so it works as part of the page
 * until src/client/list-page.ts makes it modal.
 */
function chooseDialog(list: List, feeds: ListedFeed[], found: FoundFeed[]): Html {
  const listed = new Set(feeds.map((feed) => feed.feedUrl));
  return html`<dialog
    class="feed-choice border-base-content bg-base-100 text-base-content max-w-2xl border-2 p-6"
    aria-labelledby="choose-title"
    open
  >
    <form method="post" action="/lists/${list.id}/feeds">
      <h2 class="text-h3 mb-2 font-bold" id="choose-title">Which feeds do you want?</h2>
      <p class="text-small mb-4">That address has ${countFeeds(found.length)}.</p>
      <ul class="border-base-content divide-base-300 mb-6 divide-y-2 border-y-2">
        ${found.map((feed) => choice(feed, listed.has(feed.feedUrl)))}
      </ul>
      <div class="flex gap-2">
        <button class="btn btn-primary" type="submit">Add chosen feeds</button>
        <a class="btn btn-ghost" href="/lists/${list.id}" data-close>Cancel</a>
      </div>
    </form>
  </dialog>`;
}

function choice({ format, title, feedUrl, siteUrl }: FoundFeed, alreadyListed: boolean): Html {
  return html`<li>
    <label class="flex items-start gap-3 py-3 ${alreadyListed ? '' : 'cursor-pointer'}">
      <input
        class="checkbox checkbox-primary mt-0.5"
        type="checkbox"
        name="feed"
        value="${JSON.stringify({ title, feedUrl, siteUrl })}"
        ${alreadyListed ? html`checked disabled` : ''}
      />
      <span class="min-w-0">
        <span class="block font-semibold">${title}</span>
        <span class="text-label block font-mono text-(--muted)">${feedUrl}</span>
        <span class="text-label block"
          >${format}${alreadyListed ? ', already in this list' : ''}</span
        >
      </span>
    </label>
  </li>`;
}

function feedList(list: List, feeds: ListedFeed[]): Html {
  return html`<ul class="border-base-content divide-base-300 divide-y-2 border-y-2">
    ${feeds.map((feed) => feedEntry(`/lists/${list.id}/feeds/${feed.id}`, feed))}
  </ul>`;
}

function feedEntry(path: string, { title, feedUrl, siteUrl }: ListedFeed): Html {
  return html`<li class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3">
    <div class="min-w-0 flex-1 basis-64">
      <p class="font-semibold">
        ${siteUrl === undefined ? title : html`<a class="link" href="${siteUrl}">${title}</a>`}
      </p>
      <p class="text-label font-mono">
        <a class="text-(--muted) hover:underline" href="${feedUrl}">${feedUrl}</a>
      </p>
    </div>
    <div class="flex gap-2">
      <a
        class="btn btn-sm btn-outline border-base-content"
        href="${path}/rename"
        aria-label="Rename: ${title}"
        >Rename</a
      >
      <form method="post" action="${path}/remove">
        <button
          class="btn btn-sm btn-outline btn-error"
          type="submit"
          aria-label="Remove: ${title}"
        >
          Remove
        </button>
      </form>
    </div>
  </li>`;
}

function importForm(list: List, error: string | undefined): Html {
  return html`<form
    class="border-base-content mt-10 flex flex-col gap-4 border-2 p-4"
    method="post"
    action="/lists/${list.id}/import"
    enctype="multipart/form-data"
    data-progress="Importing…"
  >
    ${formField({
      name: 'file',
      label: 'Import an OPML file',
      hint: 'Adds every feed in the file. Folders are flattened, and feeds already here stay as they are.',
      error,
      control: (attributes) =>
        html`<input
          class="file-input w-full"
          type="file"
          accept=".opml,.xml,text/x-opml,application/xml,text/xml"
          required
          ${attributes}
        />`,
    })}
    <button class="btn btn-outline border-base-content self-start" type="submit">Import</button>
  </form>`;
}
