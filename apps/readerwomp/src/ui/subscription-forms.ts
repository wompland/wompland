import type { Subscription } from '@wompland/domain';
import { html } from 'hono/html';

import { LEFT_FEED_DAYS } from '../db/feeds.ts';
import type { FollowedFeed, FollowedFolder } from '../posts.ts';
import { countFeeds } from './counts.ts';
import { formField } from './form-field.ts';
import { pageHeading } from './heading.ts';
import type { Html } from './layout.ts';
import { folderOptions, subscriptionLayout, titleField, type TitleForm } from './subscriptions.ts';

/** Why the last try changed nothing, unless a field says it. */
interface Failing {
  failure: Html | undefined;
}

/** The fields of the form. The folder is its title, blank for none. */
interface FeedFields {
  title: string;
  folder: string;
}

export interface EditFeedProps extends Failing {
  feed: FollowedFeed;
  folders: FollowedFolder[];
  /** What the form had when the person opened it. */
  shown: FeedFields;
  typed: FeedFields;
  /** What is wrong with the title. */
  error?: string | undefined;
}

/** Goes back with the form, so that only what the person changed is saved. */
const shownInput = (name: string, value: string) =>
  html`<input type="hidden" name="shown-${name}" value="${value}" />`;

export function editFeedPage(props: EditFeedProps): Html {
  const { feed, folders, shown, typed, error, failure } = props;
  return subscriptionLayout(
    'Edit feed',
    html`${pageHeading('Edit feed')} ${failure}
      <p class="text-small mb-6 font-mono">${feed.url}</p>
      <form
        class="flex flex-col gap-5"
        method="post"
        action="/subscriptions/feeds/${feed.id}/edit"
        data-progress="Saving…"
      >
        ${shownInput('title', shown.title)} ${shownInput('folder', shown.folder)}
        ${titleField({
          label: 'Title',
          hint: 'The feed’s name in your list. The feed itself does not change.',
          value: typed.title,
          error,
        })}
        ${formField({
          name: 'folder',
          label: 'Folder',
          hint: 'Make new folders at the end of the page with your subscriptions.',
          control: (attributes) =>
            html`<select class="select w-full" ${attributes}>
              ${folderOptions(folders, typed.folder)}
            </select>`,
        })}
        ${buttons(html`<button class="btn btn-primary" type="submit">Save</button>`)}
      </form>`,
  );
}

/** Asks before removing. */
export function removeFeedPage({ feed, failure }: { feed: FollowedFeed } & Failing): Html {
  const included = feed.folders.find(({ includedFrom }) => includedFrom !== null);
  return subscriptionLayout(
    'Remove feed',
    html`${pageHeading(`Remove ${feed.title}?`)} ${failure}
      <p class="text-small mb-4 font-mono">${feed.url}</p>
      <div class="mb-6">${included ? staysIncluded(included.title) : whatHappensToPosts()}</div>
      <form method="post" action="/subscriptions/feeds/${feed.id}/remove" data-progress="Removing…">
        ${buttons(html`<button class="btn btn-error" type="submit">Remove feed</button>`)}
      </form>`,
  );
}

const staysIncluded = (folder: string) =>
  html`<p>
    It leaves your own list. You still get its posts in “${folder}”, because a list that yours
    includes has it too.
  </p>`;

const whatHappensToPosts = () =>
  html`<ul class="list-disc pl-6">
    <li>Its posts leave ReaderWomp, but the ones you starred stay under Starred for good.</li>
    <li>
      ReaderWomp keeps the others for ${LEFT_FEED_DAYS} days. When you add the feed again in that
      time, they are back as they were.
    </li>
  </ul>`;

export interface EditFolderProps extends TitleForm, Failing {
  folder: OwnFolder;
  /** The title when the person opened the form. */
  shown: string;
}

/** A folder of the person's own list. */
export type OwnFolder = FollowedFolder & { listFolderId: string };

export function editFolderPage(props: EditFolderProps): Html {
  const { folder, shown, title, error, failure } = props;
  return subscriptionLayout(
    'Edit folder',
    html`${pageHeading('Edit folder')} ${failure}
      <form
        class="flex flex-col gap-5"
        method="post"
        action="${pathOf(folder)}/edit"
        data-progress="Saving…"
      >
        ${shownInput('title', shown)}
        ${titleField({
          label: 'Title',
          hint: 'The folder’s name in your list.',
          value: title,
          error,
        })}
        ${buttons(html`<button class="btn btn-primary" type="submit">Save</button>`)}
      </form>`,
  );
}

export interface DeleteFolderProps extends Failing {
  folder: OwnFolder;
  feedCount: number;
}

/** Asks before deleting. */
export function deleteFolderPage({ folder, feedCount, failure }: DeleteFolderProps): Html {
  const isEmpty = feedCount === 0;
  return subscriptionLayout(
    'Delete folder',
    html`${pageHeading(`Delete ${folder.title}?`)} ${failure}
      <p class="mb-6">
        ${
          isEmpty
            ? 'The folder has no feeds.'
            : `You keep the ${countFeeds(feedCount)} in it, and all posts. ${feedCount === 1 ? 'It is' : 'They are'} in no folder then.`
        }
      </p>
      <form method="post" action="${pathOf(folder)}/delete" data-progress="Deleting…">
        ${buttons(
          html`<button class="btn btn-error" type="submit">
            ${isEmpty ? 'Delete folder' : 'Delete folder, keep its feeds'}
          </button>`,
        )}
      </form>`,
  );
}

const pathOf = ({ listFolderId }: OwnFolder) =>
  `/subscriptions/folders/${encodeURIComponent(listFolderId)}`;

export type FoundFeed = Pick<Subscription, 'title' | 'feedUrl'> & { isListed: boolean };

export interface ChooseFeedsProps {
  found: FoundFeed[];
  /** The title of the folder for them, blank for none. */
  folder: string;
}

/** The choice between several feeds at one address. */
export function chooseFeedsPage({ found, folder }: ChooseFeedsProps): Html {
  return subscriptionLayout(
    'Which feeds do you want?',
    html`${pageHeading('Which feeds do you want?')}
      <p class="mb-4">That address has ${countFeeds(found.length)}. Nothing is added yet.</p>
      <form method="post" action="/subscriptions/feeds/chosen" data-progress="Adding…">
        <input type="hidden" name="folder" value="${folder}" />
        <ul class="border-base-content divide-base-300 mb-6 divide-y-2 border-y-2">
          ${found.map(choice)}
        </ul>
        ${buttons(html`<button class="btn btn-primary" type="submit">Add chosen feeds</button>`)}
      </form>`,
  );
}

function choice({ title, feedUrl, isListed }: FoundFeed): Html {
  return html`<li>
    <label class="flex items-start gap-3 py-3 ${isListed ? '' : 'cursor-pointer'}">
      <input
        class="checkbox checkbox-primary mt-0.5"
        type="checkbox"
        name="feed"
        value="${feedUrl}"
        ${isListed ? 'checked disabled' : ''}
      />
      <span class="min-w-0">
        <span class="block font-semibold" dir="auto">${title}</span>
        <span class="text-label block font-mono text-(--muted)">${feedUrl}</span>
        ${isListed && html`<span class="text-label block">Already in your list</span>`}
      </span>
    </label>
  </li>`;
}

const buttons = (submit: Html) =>
  html`<div class="flex flex-wrap gap-2">
    ${submit}
    <a class="btn btn-ghost" href="/subscriptions">Cancel</a>
  </div>`;
