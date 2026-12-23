import { html } from 'hono/html';

import { queryOf, startOf, type ShownList } from '../list-address.ts';
import type { FollowedFeed, FollowedFolder, PostScope, Subscriptions } from '../posts.ts';
import { feedIcon } from './feed-icon.ts';
import type { Html } from './layout.ts';
import { symbol } from './symbols.ts';

export interface SidebarProps {
  shown: ShownList;
  subscriptions: Subscriptions;
  /** Where the person changes their feeds. */
  listUrl: string;
}

/** Everything a person can read, with what is unread. On a phone the toolbar's button opens it. */
export function sidebar({ shown, subscriptions, listUrl }: SidebarProps): Html {
  const { feeds, folders, unread } = subscriptions;
  const loose = feeds.filter((feed) => feed.folders.length === 0);
  const starred: ShownList = { ...shown, view: 'starred', scope: { kind: 'everything' } };
  return html`<nav id="sidebar" class="sidebar" popover="auto" aria-label="Feeds and folders">
    <ul role="list">
      <li>
        ${entry(shown, {
          scope: { kind: 'everything' },
          icon: symbol('posts'),
          title: 'All posts',
          count: html`<span data-unread="all">${unreadCount(unread)}</span>`,
        })}
      </li>
      <li>
        <a class="side-link" href="/${queryOf(startOf(starred))}" ${current(isStarred(shown))}>
          ${symbol('star')}<span class="side-title">Starred</span>
        </a>
      </li>
    </ul>
    <ul class="side-feeds" role="list">
      ${folders.map((folder, index) =>
        folderEntry(shown, { folder, feeds: feedsIn(feeds, folder), id: `folder-${index}` }),
      )}
      ${loose.map((feed) => feedEntry(shown, feed))}
    </ul>
    <div class="side-foot">
      <a class="side-link" href="${listUrl}">
        ${symbol('settings')}<span class="side-title">Manage subscriptions</span>
      </a>
      <button class="side-link" type="button" data-show-shortcuts hidden>
        ${symbol('keyboard')}<span class="side-title">Keyboard shortcuts</span>
      </button>
    </div>
  </nav>`;
}

/** What is unread, for the sidebar and the heading. Empty when nothing is. */
export function unreadCount(unread: number): Html {
  return html`<span class="count" data-count="${unread}" ${unread === 0 ? 'hidden' : ''}
    ><span data-number>${unread.toLocaleString('en')}</span
    ><span class="sr-only"> unread</span></span
  >`;
}

interface FolderEntryProps {
  folder: FollowedFolder;
  feeds: FollowedFeed[];
  id: string;
}

function folderEntry(shown: ShownList, { folder, feeds, id }: FolderEntryProps): Html {
  const { title, unread } = folder;
  const isOpen = isShown(shown, { kind: 'folder', title }) || feeds.some(isFeedOf(shown));
  return html`<li data-folder="${title}">
    <div class="side-folder">
      <button
        class="folder-toggle"
        type="button"
        aria-expanded="${isOpen}"
        aria-controls="${id}"
        aria-label="Feeds in ${title}"
      >
        ${symbol('folder')}
      </button>
      ${entry(shown, {
        scope: { kind: 'folder', title },
        icon: undefined,
        title,
        count: html`<span data-unread="folder">${unreadCount(unread)}</span>`,
      })}
    </div>
    <ul id="${id}" role="list" ${isOpen ? '' : 'hidden'}>
      ${feeds.map((feed) => feedEntry(shown, feed))}
    </ul>
  </li>`;
}

function feedEntry(shown: ShownList, feed: FollowedFeed): Html {
  return html`<li data-feed="${feed.id}">
    ${entry(shown, {
      scope: { kind: 'feed', feedId: feed.id },
      icon: feedIcon(feed.id),
      title: feed.title,
      count: html`<span data-unread="feed">${unreadCount(feed.unread)}</span>`,
    })}
  </li>`;
}

interface EntryProps {
  scope: PostScope;
  icon: Html | undefined;
  title: string;
  count: Html;
}

/** Leads to the unread posts, or to all of them for someone who looks at all. */
function entry(shown: ShownList, { scope, icon, title, count }: EntryProps): Html {
  const view = shown.view === 'starred' ? 'unread' : shown.view;
  const isCurrent = isShown(shown, scope) && !isStarred(shown);
  return html`<a
    class="side-link"
    href="/${queryOf(startOf({ ...shown, view, scope }))}"
    ${current(isCurrent)}
    >${icon}<span class="side-title" dir="auto">${title}</span>${count}</a
  >`;
}

const current = (isCurrent: boolean) => (isCurrent ? html`aria-current="page"` : '');

const isStarred = ({ view, scope }: ShownList) => view === 'starred' && scope.kind === 'everything';

const isFeedOf = (shown: ShownList) => (feed: FollowedFeed) =>
  isShown(shown, { kind: 'feed', feedId: feed.id });

const feedsIn = (feeds: FollowedFeed[], { title }: FollowedFolder) =>
  feeds.filter((feed) => feed.folders.some((folder) => folder.title === title));

function isShown({ scope: shown }: ShownList, scope: PostScope): boolean {
  if (shown.kind === 'feed') return scope.kind === 'feed' && scope.feedId === shown.feedId;
  if (shown.kind === 'folder') return scope.kind === 'folder' && scope.title === shown.title;
  return scope.kind === 'everything';
}
