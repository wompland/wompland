import type { Url } from '@wompland/domain';
import { html } from 'hono/html';

import type { FollowedFeed, FollowedFolder, Subscriptions } from '../posts.ts';
import { count, countFeeds } from './counts.ts';
import { formField } from './form-field.ts';
import { pageHeading } from './heading.ts';
import { assetUrl, pageLayout, type Html } from './layout.ts';
import { notice } from './notices.ts';
import { syncProblems, type SyncStatusProps } from './sync-status.ts';

/** The longest title that OpmlWomp keeps. */
const MAX_TITLE_LENGTH = 300;

/** What came of the person's last step. */
export type Done =
  | { what: 'added' | 'filed' | 'saved' | 'removed'; feed: NamedFeed }
  /** `moveTo` is the folder that the person chose for a feed that is in another one. */
  | { what: 'kept'; feed: FollowedFeed; moveTo: string | undefined }
  | { what: 'chosen'; added: number; refused: number }
  /** OpmlWomp saved it, and the list here is still the old one. */
  | { what: 'unread'; refused: number }
  | { what: 'included' | 'folder-added' | 'folder-saved' | 'folder-deleted' };

type NamedFeed = Pick<FollowedFeed, 'id' | 'title'>;

/** What the person typed to add a feed, and why it could not be added. */
export interface AddForm {
  address: string;
  folder: string;
  error?: string | undefined;
}

/** A title as the person typed it, and what is wrong with it. */
export interface TitleForm {
  title: string;
  error?: string | undefined;
}

export interface SubscriptionsPageProps {
  sync: SyncStatusProps;
  /** Whether OpmlWomp has given the list yet. */
  hasList: boolean;
  /** The list's own page in OpmlWomp. */
  listUrl: string;
  done?: Done | undefined;
  /** Why the last step changed nothing, unless one of the forms says it. */
  failure?: Html | undefined;
  add?: AddForm;
  newFolder?: TitleForm;
}

/** Every feed and folder, and what the person can do with them. OpmlWomp makes each change. */
export function subscriptionsPage(props: SubscriptionsPageProps): Html {
  const { sync, hasList, listUrl, done, failure } = props;
  const { subscriptions } = sync;
  const { feeds, folders } = subscriptions;
  return subscriptionLayout(
    'Manage subscriptions',
    html`<a class="link text-small" href="/">Your posts</a>
      <div class="mt-2">${pageHeading('Manage subscriptions')}</div>
      ${done && doneNotice(done)} ${failure ?? syncProblems(sync)}
      ${addForm(ownFolders(subscriptions), props.add ?? { address: '', folder: '' })}
      <h2 class="text-h3 mt-10 mb-4 font-bold">${feedCount(feeds, hasList)}</h2>
      ${feedList(feeds.filter(isLoose).map(ownFeed))}
      ${folders.map((folder, index) => folderSection(folder, { feeds, listUrl, index }))}
      ${newFolderForm(props.newFolder ?? { title: '' })}
      <p class="mt-10">
        On <a class="link" href="${listUrl}">your list’s page in OpmlWomp</a> you can include other
        lists, import an OPML file, and choose who can read the list.
      </p>`,
  );
}

/** Every page here has the script that says when a form is on its way. */
export function subscriptionLayout(title: string, body: Html): Html {
  const script = html`<script type="module" src="${assetUrl('subscriptions.js')}"></script>`;
  return pageLayout(title, body, script);
}

/** The folders that feeds can be put in. */
export const ownFolders = ({ folders }: Pick<Subscriptions, 'folders'>) =>
  folders.filter(({ listFolderId }) => listFolderId !== null);

/** The one folder of the person's own list that a feed is in, if any. Included lists have others. */
export const ownFolderOf = ({ folders }: Pick<FollowedFeed, 'folders'>) =>
  folders.find(({ includedFrom }) => includedFrom === null)?.title;

const isLoose = (feed: FollowedFeed) => feed.listFeedId !== null && ownFolderOf(feed) === undefined;

function feedCount(feeds: FollowedFeed[], hasList: boolean): string {
  if (!hasList) return 'Your feeds are not here yet';
  return feeds.length === 0 ? 'No feeds yet' : countFeeds(feeds.length);
}

const SOON = 'within a few minutes';

function doneNotice(done: Done): Html {
  return html`<div
    class="border-base-content bg-base-200 mb-6 border-2 px-4 py-3 wrap-anywhere"
    role="status"
  >
    ${doneText(done)}
  </div>`;
}

function doneText(done: Done): Html | string {
  switch (done.what) {
    case 'added':
      return html`Added ${feedLink(done.feed)}. Its posts show here ${SOON}.`;
    case 'filed':
      return html`${feedLink(done.feed)} was in your list already, in no folder. It is in the folder
      you chose now.`;
    case 'kept':
      return keptText(done.feed, done.moveTo);
    case 'saved':
      return html`Saved ${feedLink(done.feed)}.`;
    case 'removed':
      return html`Removed ${done.feed.title}.`;
    case 'chosen':
      return chosenText(done);
    case 'unread':
      return `This is saved in OpmlWomp, but ReaderWomp could not read the list after that. It shows here when ReaderWomp can read the list again.${done.refused === 0 ? '' : ` ${refusedText(done.refused)}`}`;
    case 'included':
      return `That address is a list of feeds, and your list now includes it. Its feeds show here when RiverWomp has read them, ${SOON}.`;
    case 'folder-added':
      return 'The folder is there now. Choose it when you add or edit a feed.';
    case 'folder-saved':
      return 'The folder has its new name.';
    case 'folder-deleted':
      return 'The folder is deleted. Its feeds are still in your list, in no folder.';
  }
}

function keptText(feed: FollowedFeed, moveTo: string | undefined): Html {
  const folder = ownFolderOf(feed);
  const where = folder === undefined ? 'in no folder' : html`in the folder “${folder}”`;
  return html`<p>
      ${feedLink(feed)} is in your list already,
      ${where}${moveTo === undefined ? '' : ', and it stays there'}.
    </p>
    ${
      moveTo !== undefined &&
      html`<form
        class="mt-3"
        method="post"
        action="/subscriptions/feeds/${feed.id}/edit"
        data-progress="Moving…"
      >
        <input type="hidden" name="folder" value="${moveTo}" />
        <button class="btn btn-sm btn-primary" type="submit">Move it to “${moveTo}”</button>
      </form>`
    }`;
}

function chosenText({ added, refused }: { added: number; refused: number }): string {
  const failed = refusedText(refused);
  if (added === 0) return failed;
  const posts = `Added ${countFeeds(added)}. The posts show here ${SOON}.`;
  return refused === 0 ? posts : `${posts} ${failed}`;
}

const refusedText = (refused: number) =>
  `OpmlWomp could not read ${count(refused, 'feed')}, so ${refused === 1 ? 'it was' : 'they were'} not added.`;

const feedLink = ({ id, title }: NamedFeed) =>
  html`<a class="link font-semibold" dir="auto" href="/?view=all&amp;feed=${id}">${title}</a>`;

function addForm(folders: FollowedFolder[], { address, folder, error }: AddForm): Html {
  return html`<form method="post" action="/subscriptions/feeds" data-progress="Looking…">
    ${formField({
      name: 'address',
      label: 'Add a feed',
      hint: 'The address of a feed, a site, or a YouTube channel, video or playlist. Looking for its feed can take up to 20 seconds.',
      error,
      control: (attributes) =>
        html`<div class="flex flex-wrap gap-2">
          <input
            class="input aria-invalid:border-error min-w-0 flex-1 basis-64 font-mono"
            type="text"
            inputmode="url"
            value="${address}"
            placeholder="example.com"
            autocapitalize="none"
            autocomplete="off"
            spellcheck="false"
            required
            ${attributes}
          />
          ${
            folders.length > 0 &&
            html`<select class="select w-auto max-w-full" name="folder" aria-label="Folder">
              ${folderOptions(folders, folder)}
            </select>`
          }
          <button class="btn btn-primary" type="submit">Add</button>
        </div>`,
    })}
    <p class="text-small font-semibold" role="status" data-progress-note></p>
  </form>`;
}

/** Folders go by title, because no two in a list have the same. */
export function folderOptions(folders: FollowedFolder[], chosen: string | undefined): Html {
  return html`<option value="">No folder</option>
    ${folders.map(
      ({ title }) =>
        html`<option value="${title}" ${title === chosen ? 'selected' : ''}>${title}</option>`,
    )}`;
}

interface FolderSectionProps {
  feeds: FollowedFeed[];
  listUrl: string;
  index: number;
}

function folderSection(
  folder: FollowedFolder,
  { feeds, listUrl, index }: FolderSectionProps,
): Html {
  const { title, listFolderId } = folder;
  const own = feeds.filter((feed) => feed.listFeedId !== null && ownFolderOf(feed) === title);
  const included = feeds.filter((feed) => includedInto(title, feed).length > 0);
  const lists = [...new Set(included.flatMap((feed) => includedInto(title, feed)))];
  return html`<section class="mt-10" aria-labelledby="folder-${index}">
    <div class="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div class="min-w-0 flex-1 basis-64">
        <h3 class="text-h3 font-bold" id="folder-${index}" dir="auto">${title}</h3>
        <p class="text-small text-(--muted)">${countFeeds(new Set([...own, ...included]).size)}</p>
      </div>
      ${listFolderId !== null && lists.length === 0 && folderButtons(title, listFolderId)}
    </div>
    ${lists.length > 0 && includedNote({ lists, listUrl, isAlsoOwn: listFolderId !== null })}
    ${feedList([...own.map(ownFeed), ...included.map(includedFeed)])}
  </section>`;
}

/** The addresses of the included lists that put a feed in the folder with this title. */
const includedInto = (title: string, { folders }: FollowedFeed): Url[] =>
  folders.flatMap((folder) =>
    folder.title === title && folder.includedFrom !== null ? [folder.includedFrom] : [],
  );

function folderButtons(title: string, id: string): Html {
  const path = `/subscriptions/folders/${encodeURIComponent(id)}`;
  return html`<div class="flex gap-2">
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
  </div>`;
}

interface IncludedNoteProps {
  lists: Url[];
  listUrl: string;
  isAlsoOwn: boolean;
}

/** Why the feeds of an included list have no buttons, and where they can be changed. */
function includedNote({ lists, listUrl, isAlsoOwn }: IncludedNoteProps): Html {
  return html`<div class="text-small border-base-300 mb-4 border-l-4 pl-3 wrap-anywhere">
    <p>
      ${isAlsoOwn ? 'The feeds marked “Included” come' : 'These feeds come'} from
      ${lists.length === 1 ? 'another list' : 'other lists'} that your list includes, so they can be
      changed only there:
      ${lists.map((url, index) => html`${index > 0 ? ', ' : ''}<a class="link font-mono text-label" href="${url}">${url}</a>`)}
    </p>
    <p>
      To stop getting them, remove the included list from
      <a class="link" href="${listUrl}">yours in OpmlWomp</a>.
      ${isAlsoOwn && 'Your own folder has the same name as one there, so it can be changed only in OpmlWomp.'}
    </p>
  </div>`;
}

function feedList(rows: Html[]): Html | undefined {
  if (rows.length === 0) return undefined;
  return html`<ul class="border-base-content divide-base-300 divide-y-2 border-y-2">
    ${rows}
  </ul>`;
}

function ownFeed(feed: FollowedFeed): Html {
  const path = `/subscriptions/feeds/${feed.id}`;
  return feedRow(
    feed,
    html`<div class="flex gap-2">
      <a
        class="btn btn-sm btn-outline border-base-content"
        href="${path}/edit"
        aria-label="Edit: ${feed.title}"
        >Edit</a
      >
      <a
        class="btn btn-sm btn-outline btn-error"
        href="${path}/remove"
        aria-label="Remove: ${feed.title}"
        >Remove</a
      >
    </div>`,
  );
}

const includedFeed = (feed: FollowedFeed) =>
  feedRow(feed, html`<span class="text-small text-(--muted)">Included</span>`);

function feedRow(feed: FollowedFeed, aside: Html): Html {
  return html`<li class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3">
    <div class="min-w-0 flex-1 basis-64">
      <p>${feedLink(feed)}</p>
      <p class="text-label font-mono text-(--muted)">${feed.url}</p>
    </div>
    ${aside}
  </li>`;
}

function newFolderForm({ title, error }: TitleForm): Html {
  return html`<form
    class="border-base-content mt-10 flex flex-col gap-4 border-2 p-4"
    method="post"
    action="/subscriptions/folders"
    data-progress="Creating…"
  >
    ${titleField({
      label: 'New folder',
      hint: 'NetNewsWire shows a folder once it has a feed.',
      value: title,
      error,
    })}
    <button class="btn btn-outline border-base-content self-start" type="submit">
      Create folder
    </button>
  </form>`;
}

export interface TitleFieldProps {
  label: string;
  hint: string;
  value: string;
  error?: string | undefined;
}

export function titleField({ value, ...field }: TitleFieldProps): Html {
  return formField({
    ...field,
    name: 'title',
    control: (attributes) =>
      html`<input
        class="input aria-invalid:border-error w-full"
        value="${value}"
        maxlength="${MAX_TITLE_LENGTH}"
        autocomplete="off"
        required
        ${attributes}
      />`,
  });
}

/** A refusal that no field on the page can show. */
export const refusalNotice = (why: string): Html =>
  notice(
    html`<p class="font-semibold">Nothing was changed.</p>
      <p>${why}</p>`,
  );
