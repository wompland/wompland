import { pageHeading } from '@wompland/pages';
import { html } from 'hono/html';

import type { ListSummary } from '../opml-lists.ts';
import type { SetupStep } from '../setup.ts';
import type { ListState } from './settings.ts';
import { countFeeds } from './counts.ts';
import { pageLayout, type Html } from './layout.ts';

/** Connecting is no step to a person, because it mostly needs nothing from them. */
type ShownStep = Exclude<SetupStep, 'connect'>;

const STEP_LABELS: Record<ShownStep, string> = {
  'choose-list': 'Choose your list',
  'follow-list': 'Get your posts',
};

/** One step of setup, under a line that says how far the person is. */
function setupPage(current: ShownStep, body: Html): Html {
  const names = Object.keys(STEP_LABELS) as ShownStep[];
  return pageLayout(
    'Set up',
    html`${pageHeading('Set up ReaderWomp')}
      <ol class="text-small mb-8 flex flex-wrap gap-x-8 gap-y-2">
        ${names.map(
          (name, index) =>
            html`<li
              class="${name === current ? 'font-bold' : 'text-(--muted)'}"
              ${name === current ? html`aria-current="step"` : ''}
            >
              ${index + 1}. ${STEP_LABELS[name]}
            </li>`,
        )}
      </ol>
      ${body}`,
  );
}

/** For someone whom AuthWomp wants to ask first. */
export function connectPage(): Html {
  return pageLayout(
    'Set up',
    html`${pageHeading('Set up ReaderWomp')}
      <p class="mb-4">
        ReaderWomp reads your list of feeds in OpmlWomp and gets their posts from RiverWomp, also
        while you are away. AuthWomp shows what that allows, and asks if you agree.
      </p>
      <p class="mb-8">You can end it at any time on your AuthWomp account page.</p>
      <a class="btn btn-primary" href="/auth/connect?return_to=%2Fsetup">Connect</a>`,
  );
}

/** Why ReaderWomp cannot get at the person's lists, which it does not try again by itself. */
export function connectProblemPage(notice: Html): Html {
  return pageLayout(
    'Set up',
    html`${pageHeading('Set up ReaderWomp')} ${notice}
      <a class="btn btn-primary" href="/auth/connect?return_to=%2Fsetup">Try again</a>`,
  );
}

/** What people get where the sign-in server is not AuthWomp, the only one that connects womps. */
export function cannotConnectPage(): Html {
  return pageLayout(
    'Not available',
    html`${pageHeading('ReaderWomp cannot work here')}
      <p class="mb-4">
        ReaderWomp gets its feeds and posts from other apps. The sign-in server here cannot connect
        it to them.
      </p>
      <p>Whoever runs this ReaderWomp can fix that by using AuthWomp as the sign-in server.</p>`,
  );
}

/** What OpmlWomp takes. A much longer title would also not fit in the cookie of a new connection. */
const MAX_TITLE_LENGTH = 200;

export interface ChooseListProps {
  lists: ListSummary[];
  notice?: Html | undefined;
  /** The name typed for a new list. */
  title: string;
  titleError?: string | undefined;
}

export function chooseListPage({ lists, notice, title, titleError }: ChooseListProps): Html {
  return setupPage(
    'choose-list',
    html`${notice}
      <p class="mb-8">
        ReaderWomp shows the posts of the feeds on one list. OpmlWomp keeps the list, so it stays
        yours whatever you do here. RiverWomp gathers the posts. When you use a private list,
        ReaderWomp has OpmlWomp let RiverWomp read it too, and nobody else.
      </p>
      ${lists.length === 0 ? '' : existingLists(lists)}
      ${newList({ title, titleError, isOnlyWay: lists.length === 0 })}`,
  );
}

function existingLists(lists: ListSummary[]): Html {
  return html`<form class="mb-10" method="post" action="/setup/list">
    <fieldset>
      <legend class="text-h3 mb-3 font-bold">Use one of your lists</legend>
      <ul class="border-base-content divide-base-content mb-5 divide-y-2 border-y-2">
        ${lists.map(
          ({ id, title, feedCount, private: isPrivate }) =>
            html`<li>
              <label class="flex cursor-pointer items-center gap-4 py-3">
                <input class="radio" type="radio" name="list" value="${id}" required />
                <span class="min-w-0 flex-1 font-semibold">${title}</span>
                <span class="text-small shrink-0 text-(--muted)"
                  >${isPrivate ? 'Private, ' : ''}${countFeeds(feedCount)}</span
                >
              </label>
            </li>`,
        )}
      </ul>
    </fieldset>
    <button class="btn btn-primary" type="submit">Use this list</button>
  </form>`;
}

interface NewListProps {
  title: string;
  titleError: string | undefined;
  isOnlyWay: boolean;
}

function newList({ title, titleError, isOnlyWay }: NewListProps): Html {
  const invalid = html`aria-invalid="true" aria-describedby="title-error title-hint" autofocus`;
  return html`<form method="post" action="/setup/new-list">
    <h2 class="text-h3 mb-3 font-bold">
      ${isOnlyWay ? 'You have no lists yet, so make your first' : 'Or start a new list'}
    </h2>
    <div class="mb-5 flex flex-col gap-1">
      <label class="caps-label" for="title">Name</label>
      <input
        class="input aria-invalid:border-error w-full"
        id="title"
        name="title"
        value="${title}"
        maxlength="${MAX_TITLE_LENGTH}"
        autocomplete="off"
        required
        ${titleError === undefined ? html`aria-describedby="title-hint"` : invalid}
      />
      ${
        titleError === undefined
          ? ''
          : html`<p class="text-small text-error font-semibold" id="title-error">${titleError}</p>`
      }
      <p class="text-label text-(--muted)" id="title-hint">
        OpmlWomp makes the list, and it is private. Only you can read it, and RiverWomp, which gets
        the posts for you.
      </p>
    </div>
    <button class="btn ${isOnlyWay ? 'btn-primary' : 'btn-outline'}" type="submit">
      Create list
    </button>
  </form>`;
}

export interface FollowListProps {
  list: ListState | undefined;
  /** What went wrong the last time, or stands in the way. */
  notice?: Html | undefined;
  /** Whether this needs another connection before it can work. */
  needsConnecting: boolean;
  /** Whether RiverWomp has the river already, and only could not read the list. */
  isFollowed: boolean;
}

/** The last step. It runs by itself after a list is chosen, so this shows when that did not finish. */
export function followListPage({
  list,
  notice,
  needsConnecting,
  isFollowed,
}: FollowListProps): Html {
  return setupPage(
    'follow-list',
    html`${notice}
      <p class="mb-8">
        ${
          list === undefined || 'problem' in list
            ? 'Your list is chosen.'
            : html`Your list is <strong>${list.title}</strong>.`
        }
        ${isFollowed ? '' : 'RiverWomp still has to follow it, so that its posts come here.'} What
        is done so far is kept, so you can do this again at any time.
      </p>
      <div class="flex flex-wrap items-center gap-4">
        ${needsConnecting && html`<a class="btn btn-primary" href="/auth/connect?return_to=%2Fsetup">Try again</a>`}
        <form method="post" action="/setup/river">
          <button class="btn ${needsConnecting ? 'btn-outline' : 'btn-primary'}" type="submit">
            Get my posts
          </button>
        </form>
        <form method="post" action="/setup/unlink">
          <button class="btn btn-outline" type="submit">Choose another list</button>
        </form>
      </div>`,
  );
}

/** The list step while OpmlWomp cannot be asked for the lists. */
export function listsUnavailablePage(notice: Html): Html {
  return setupPage(
    'choose-list',
    html`${notice}<a class="btn btn-primary" href="/setup">Try again</a>`,
  );
}
