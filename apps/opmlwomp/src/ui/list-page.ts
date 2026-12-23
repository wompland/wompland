import type { Url } from '@wompland/domain';
import { html } from 'hono/html';

import type {
  AddOutcome,
  List,
  ListContents,
  ListedFeed,
  ListedFolder,
  ListedInclude,
} from '../db/lists.ts';
import type { FoundFeed } from '../discover/discover.ts';
import type { SharingWomp } from '../sharing.ts';
import { countContents, countFeeds } from './counts.ts';
import { newFolderForm } from './folder-form.ts';
import { folderOptions } from './folder-options.ts';
import { formField } from './form-field.ts';
import { assetUrl, pageLayout, type Html } from './layout.ts';
import { listUses, type ShownListUse } from './list-uses.ts';
import {
  attentionNote,
  feedAnchor,
  includeAnchor,
  problemLines,
  updateAddressForm,
  type ListProblems,
} from './problems.ts';
import type { TitleForm } from './title-field.ts';
import { visibilitySection } from './visibility.ts';

export interface ShownList {
  list: List;
  /** Where the list is published. */
  address: string;
  contents: ListContents;
  problems: ListProblems;
  /** Where the person uses the list in other womps. */
  uses: ShownListUse[];
  /** The womps the list can be shared with. */
  womps: SharingWomp[];
  /** Those of them that may read it. */
  readers: SharingWomp[];
}

/** What came of the person's last step on the page. */
export interface ListPageState {
  /** What the feeds or lists they gave changed. */
  outcome?: AddOutcome | undefined;
  /** The address they typed, to show it again. */
  typed?: string;
  /** The id of the folder they chose for it, blank for none. */
  folderId?: string;
  /** Why it could not be added. */
  addError?: string;
  /** The feeds found there, for them to choose from. */
  found?: FoundFeed[];
  /** The folder that could not be made. */
  newFolder?: TitleForm;
  importError?: string;
}

export function listPage(shown: ShownList, state: ListPageState): Html {
  const { list, address, contents, problems } = shown;
  const { subscriptions, includes, folders } = contents;
  const feeds = [...subscriptions, ...folders.flatMap((folder) => folder.subscriptions)];
  const row = feedRow(list, problems, new Set(feeds.map(({ feedUrl }) => feedUrl)));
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
      ${publishedAddress(address)} ${listUses(shown.uses)} ${visibilitySection(shown)}
      ${outcomeNotice(state.outcome)}
      ${attentionNote(
        feeds.filter((feed) => problems.ofFeed(feed).length > 0),
        includes.filter((include) => problems.ofInclude(include).length > 0),
      )}
      ${addForm(list, folders, state)}
      ${state.found === undefined ? '' : chooseDialog(list, feeds, state.found, state.folderId)}
      <h2 class="text-h3 mt-10 mb-4 font-bold">
        ${
          feeds.length + includes.length === 0
            ? 'No feeds yet'
            : countContents(feeds.length, includes.length)
        }
      </h2>
      ${feedList(subscriptions.map(row))} ${includesSection(list, includes, problems)}
      ${folders.map((folder) => folderSection(list, folder, row))}
      ${newFolderForm(list, state.newFolder ?? { title: '' })}
      ${importForm(list, state.importError)}`,
  );
}

function publishedAddress(address: string): Html {
  return html`<p class="text-small mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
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

function outcomeNotice(outcome: AddOutcome | undefined): Html {
  if (outcome === undefined) return html``;
  return html`<p class="border-base-content bg-base-200 mb-6 border-2 px-4 py-3" role="status">
    ${outcomeMessage(outcome)}
  </p>`;
}

function outcomeMessage({ added, filed, included, changed }: AddOutcome): string {
  const parts = [
    ...(added > 0 ? [`Added ${countFeeds(added)}.`] : []),
    ...(filed > 0 ? [`Moved ${countFeeds(filed)} already in the list into folders.`] : []),
    ...(included > 0 ? [includedMessage(included)] : []),
  ];
  if (parts.length > 0) return parts.join(' ');
  return changed
    ? 'No feeds to add. Feeds already in the list gained descriptions they lacked.'
    : 'Nothing to add. The list already has it.';
}

function includedMessage(count: number): string {
  return count === 1
    ? 'Included 1 list, beside the folders and not in one. Readers get its feeds from its own address, so none are copied here.'
    : `Included ${count} lists, beside the folders and not in one. Readers get their feeds from the lists’ own addresses, so none are copied here.`;
}

function addForm(
  list: List,
  folders: ListedFolder[],
  { typed = '', folderId, addError }: ListPageState,
): Html {
  return html`<form method="post" action="/lists/${list.id}/find" data-progress="Looking…">
    ${formField({
      name: 'address',
      label: 'Add a feed or an OPML list',
      hint: 'The address of a feed, a site, or a YouTube channel, video or playlist. An OPML list is included by its address, beside the folders.',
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
          ${folders.length === 0 ? '' : folderSelect(folders, folderId)}
          <button class="btn btn-primary" type="submit">Add</button>
        </div>`,
    })}
  </form>`;
}

function folderSelect(folders: ListedFolder[], chosenId: string | undefined): Html {
  return html`<select class="select w-auto max-w-full" name="folder" aria-label="Folder">
    ${folderOptions(folders, chosenId)}
  </select>`;
}

/**
 * The choice between several feeds. It arrives open, so it works as part of the page
 * until src/client/list-page.ts makes it modal.
 */
function chooseDialog(
  list: List,
  feeds: ListedFeed[],
  found: FoundFeed[],
  folderId: string | undefined,
): Html {
  const listed = new Set(feeds.map((feed) => feed.feedUrl));
  return html`<dialog
    class="feed-choice border-base-content bg-base-100 text-base-content max-w-2xl border-2 p-6"
    aria-labelledby="choose-title"
    open
  >
    <form method="post" action="/lists/${list.id}/feeds">
      <input type="hidden" name="folder" value="${folderId ?? ''}" />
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

function folderSection(list: List, folder: ListedFolder, row: (feed: ListedFeed) => Html): Html {
  const { id, title, subscriptions } = folder;
  const path = `/lists/${list.id}/folders/${id}`;
  return html`<section class="mt-10" aria-labelledby="folder-${id}">
    <div class="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div class="min-w-0 flex-1 basis-64">
        <h3 class="text-h3 font-bold" id="folder-${id}">${title}</h3>
        <p class="text-small text-(--muted)">${countFeeds(subscriptions.length)}</p>
      </div>
      <div class="flex gap-2">
        <a
          class="btn btn-sm btn-outline border-base-content"
          href="${path}/edit"
          aria-label="Edit folder: ${title}"
          >Edit</a
        >
        <a
          class="btn btn-sm btn-outline btn-error"
          href="${path}/delete"
          aria-label="Delete folder: ${title}"
          >Delete</a
        >
      </div>
    </div>
    ${feedList(subscriptions.map(row))}
  </section>`;
}

function includesSection(list: List, includes: ListedInclude[], problems: ListProblems): Html {
  if (includes.length === 0) return html``;
  return html`<section class="mt-10" aria-labelledby="includes">
    <h3 class="text-h3 font-bold" id="includes">Included lists</h3>
    <p class="text-small mb-4 text-(--muted)">
      Readers that follow includes get the feeds in these lists from the addresses below.
    </p>
    ${entries(
      includes.map((include) =>
        entry({
          anchor: includeAnchor(include),
          path: `/lists/${list.id}/includes/${include.id}`,
          title: include.title,
          address: include.url,
          edit: 'Edit title',
          notes: problemLines(problems.ofInclude(include), new Set()),
        }),
      ),
    )}
  </section>`;
}

/** Shows a feed of the list, whose feeds have the `listed` addresses. */
function feedRow(list: List, problems: ListProblems, listed: ReadonlySet<Url>) {
  return (feed: ListedFeed): Html => {
    const path = `/lists/${list.id}/feeds/${feed.id}`;
    const own = problems.ofFeed(feed);
    return entry({
      anchor: feedAnchor(feed),
      path,
      title: feed.title,
      siteUrl: feed.siteUrl,
      address: feed.feedUrl,
      edit: 'Edit',
      notes: problemLines(own, listed),
      fix: updateAddressForm(path, feed, own, listed),
    });
  };
}

function feedList(rows: Html[]): Html {
  return rows.length === 0 ? html`` : entries(rows);
}

function entries(items: Html[]): Html {
  return html`<ul class="border-base-content divide-base-300 divide-y-2 border-y-2">
    ${items}
  </ul>`;
}

interface Entry {
  /** The id that links on the page lead to. */
  anchor: string;
  /** Where its edit page and its remove form are. */
  path: string;
  title: string;
  siteUrl?: string | undefined;
  address: string;
  /** What the edit button says. */
  edit: string;
  /** What is wrong with it. */
  notes: Html[];
  /** The form that puts it right. */
  fix?: Html;
}

function entry({ anchor, path, title, siteUrl, address, edit, notes, fix }: Entry): Html {
  return html`<li
    class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3"
    id="${anchor}"
  >
    <div class="min-w-0 flex-1 basis-64">
      <p class="font-semibold">
        ${siteUrl === undefined ? title : html`<a class="link" href="${siteUrl}">${title}</a>`}
      </p>
      <p class="text-label font-mono">
        <a class="text-(--muted) hover:underline" href="${address}">${address}</a>
      </p>
      ${notes}
    </div>
    <div class="flex flex-wrap gap-2">
      ${fix}
      <a
        class="btn btn-sm btn-outline border-base-content"
        href="${path}/edit"
        aria-label="${edit}: ${title}"
        >${edit}</a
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
      hint: 'Adds every feed in the file, in its folders. Feeds already here keep their title and folder, and those in no folder move into the file’s. Lists that the file includes are included here too.',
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
