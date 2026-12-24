import { html } from 'hono/html';

import { queryOf, startOf, type ShownList } from '../list-address.ts';
import { unreadIn } from '../subscriptions.ts';
import { count } from './counts.ts';
import { readerLayout, type Html } from './layout.ts';
import { postRows, type PostListProps } from './post-list.ts';
import { connectProblemNotice, type ConnectFailure } from './notices.ts';
import { shortcutsDialog } from './shortcuts.ts';
import { sidebar, unreadCount } from './sidebar.ts';
import { symbol } from './symbols.ts';
import { syncProblems, type SyncStatusProps } from './sync-status.ts';

/** What “Mark all read” just did, so that it can be undone. */
export interface MarkedRead {
  at: Date;
  posts: number;
}

export interface ReaderPageProps extends PostListProps {
  sync: SyncStatusProps;
  /** The list's page in OpmlWomp. */
  listUrl: string;
  timeZone: string;
  markedRead: MarkedRead | undefined;
  /** Why the person just came back without a new connection. */
  connectFailure: ConnectFailure | undefined;
}

export function readerPage(props: ReaderPageProps): Html {
  const { shown, list, sync, listUrl, timeZone, markedRead, connectFailure } = props;
  const title = titleOf(props);
  return readerLayout(
    { title, timeZone },
    html`<div class="reader">
        ${sidebar({ shown, subscriptions: sync.subscriptions, listUrl })}
        <main>
          <div class="reader-heading">
            <h1 dir="auto">${title}</h1>
            <span data-unread="shown">${unreadCount(unreadIn(shown, sync.subscriptions))}</span>
          </div>
          ${toolbar(shown, list.until, markedRead)}
          <div class="reader-problems">
            ${syncProblems(sync)} ${connectFailure && connectProblemNotice(connectFailure)}
          </div>
          <form id="marks" method="post" action="/marks">${backTo(shown)}</form>
          <div
            id="posts"
            tabindex="-1"
            data-posts
            data-list="${queryOf(startOf(shown))}"
            data-until="${list.until.getTime()}"
          >
            ${
              list.startsLater &&
              html`<p class="more">
                <a class="btn btn-outline" href="/${queryOf(startOf(shown))}"
                  >Show the list from its start</a
                >
              </p>`
            }
            ${list.posts.length === 0 ? nothing(props) : postRows(props)}
          </div>
          <noscript><p class="reader-hint">${WITHOUT_SCRIPT}</p></noscript>
        </main>
      </div>
      ${messages(shown, markedRead)} ${shortcutsDialog()}`,
  );
}

const WITHOUT_SCRIPT =
  'Without JavaScript, opening an original does not mark a post as read, and new posts show only when you load the page again.';

function toolbar(shown: ShownList, until: Date, markedRead: MarkedRead | undefined): Html {
  const views = { unread: 'Unread', starred: 'Starred', all: 'All' };
  const otherOrder = shown.order === 'newest' ? 'oldest' : 'newest';
  return html`<div class="toolbar">
    <button class="tool" type="button" popovertarget="sidebar" aria-label="Feeds and folders">
      ${symbol('menu')}
    </button>
    <nav class="views" aria-label="Which posts">
      ${(Object.keys(views) as ShownList['view'][]).map(
        (view) =>
          html`<a
            href="/${queryOf({ ...startOf(shown), view })}"
            ${view === shown.view ? html`aria-current="page"` : ''}
            >${views[view]}</a
          >`,
      )}
    </nav>
    ${
      // Among the starred posts it would mark posts that the person does not see.
      shown.view !== 'starred' &&
      html`<form method="post" action="/read-all" data-read-all>
        ${backTo(shown)}<input type="hidden" name="until" value="${until.getTime()}" />
        ${markedRead && markedMoment(markedRead)}
        <button class="tool">
          ${symbol('allRead')}<span class="tool-name">Mark all read</span>
        </button>
      </form>`
    }
    <a class="tool" href="/${queryOf({ ...startOf(shown), order: otherOrder })}">
      ${symbol(shown.order === 'newest' ? 'newestFirst' : 'oldestFirst')}
      <span class="tool-name">${shown.order === 'newest' ? 'Newest' : 'Oldest'} first</span>
      <span class="sr-only">, change to ${otherOrder} first</span>
    </a>
    <form method="post" action="/refresh" data-refresh>
      ${backTo(shown)}
      <button class="tool">${symbol('refresh')}<span class="tool-name">Refresh</span></button>
    </form>
  </div>`;
}

/** Where the page goes back to after a form was sent. */
const backTo = (shown: ShownList) =>
  html`<input type="hidden" name="back" value="${queryOf(shown)}" />`;

const markedMoment = ({ at }: MarkedRead) =>
  html`<input type="hidden" name="marked" value="${at.getTime()}" />`;

/** At the edge of the window, so that nothing it says moves the list. The script shows the rest. */
function messages(shown: ShownList, markedRead: MarkedRead | undefined): Html {
  const start = queryOf(startOf(shown));
  return html`<div class="messages" role="status" data-messages>
      ${
        markedRead &&
        html`<div class="message" data-message="marked-read">
          <span>${count(markedRead.posts, 'post')} marked as read.</span>
          <form method="post" action="/read-all/undo">
            <input type="hidden" name="back" value="${start}" />
            ${markedMoment(markedRead)}
            <button class="btn btn-sm">Undo</button>
          </form>
        </div>`
      }
      <div class="message" data-message="new-posts" hidden>
        <a class="btn btn-sm btn-primary" href="/${start}" data-new-posts></a>
      </div>
      <div class="message message-problem" data-message="unsaved" hidden>
        <span data-unsaved></span>
        <button class="btn btn-sm" type="button" data-save-now>Try now</button>
        <a class="btn btn-sm" href="/${start}" data-sign-in hidden>Sign in</a>
      </div>
    </div>
    <p class="sr-only" role="status" data-announcement></p>`;
}

/** Why the list is empty, and what to do about it. */
function nothing({ shown, sync, listUrl }: ReaderPageProps): Html {
  const { subscriptions, state, awaitsFirstPosts } = sync;
  if (shown.view === 'starred') {
    return empty(
      'No starred posts here',
      html`Star a post to find it here for as long as you like.`,
    );
  }
  if (awaitsFirstPosts) {
    return html`<div data-first-posts>
      ${empty('Getting your posts', html`RiverWomp reads your feeds now. The first posts show here within a few minutes.`)}
    </div>`;
  }
  // While OpmlWomp cannot be asked, nobody knows which feeds the list has.
  if (subscriptions.feeds.length === 0 && state.opmlWomp === undefined) {
    return empty(
      'Your list has no feeds yet',
      html`<a class="link" href="${listUrl}">Add your first feed in OpmlWomp</a>. Its posts show
        here a few minutes later.`,
    );
  }
  const { scope } = shown;
  const feed = subscriptions.feeds.find(({ id }) => scope.kind === 'feed' && id === scope.feedId);
  if (feed?.riverFeedId === null) {
    return empty(
      'No posts here yet',
      html`RiverWomp has not read this feed yet. Its posts show here within a few minutes.`,
    );
  }
  if (state.finishedAt === undefined) {
    return empty('No posts yet', html`They show here when ReaderWomp can get them.`);
  }
  if (shown.view === 'all')
    return empty('No posts here yet', html`RiverWomp has found none so far.`);
  const all = queryOf({ ...startOf(shown), view: 'all' });
  return empty('Nothing left to read', html`<a class="link" href="/${all}">Show all posts</a>`);
}

function empty(title: string, text: Html): Html {
  return html`<div class="empty">
    <p class="text-h3 mb-2 font-bold">${title}</p>
    <p>${text}</p>
  </div>`;
}

function titleOf({ shown, titleOfFeed }: ReaderPageProps): string {
  const { scope, view } = shown;
  if (scope.kind === 'feed') return titleOfFeed(scope.feedId);
  if (scope.kind === 'folder') return scope.title;
  return view === 'starred' ? 'Starred' : 'All posts';
}
