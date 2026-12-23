import { html } from 'hono/html';

import type { ListSummary } from '../opml-lists.ts';
import type { SetupStep } from '../setup.ts';
import { countFeeds } from './counts.ts';
import { pageHeading } from './heading.ts';
import { pageLayout, type Html } from './layout.ts';

const STEP_LABELS: Record<SetupStep, string> = {
  connect: 'Connect',
  'choose-list': 'Choose your list',
};

/** One step of setup, under a line that says how far the person is. */
function setupPage(current: SetupStep, body: Html): Html {
  const names = Object.keys(STEP_LABELS) as SetupStep[];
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

export function connectPage(notice: Html | undefined): Html {
  return setupPage(
    'connect',
    html`${notice}
      <p class="mb-4">
        ReaderWomp reads your list of feeds in OpmlWomp and gets their posts from RiverWomp, also
        while you are away. AuthWomp shows what that allows, and asks if you agree.
      </p>
      <p class="mb-8">You can end it at any time on your AuthWomp account page.</p>
      <a class="btn btn-primary" href="/auth/connect?return_to=%2Fsetup">Connect</a>`,
  );
}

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
        yours whatever you do here.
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
          ({ id, title, feedCount }) =>
            html`<li>
              <label class="flex cursor-pointer items-center gap-4 py-3">
                <input class="radio" type="radio" name="list" value="${id}" required />
                <span class="min-w-0 flex-1 font-semibold">${title}</span>
                <span class="text-small shrink-0 text-(--muted)">${countFeeds(feedCount)}</span>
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
        OpmlWomp makes the list. It publishes it at an address of its own, and anyone who has the
        address can read the list.
      </p>
    </div>
    <button class="btn ${isOnlyWay ? 'btn-primary' : 'btn-outline'}" type="submit">
      Create list
    </button>
  </form>`;
}

/** The list step while OpmlWomp cannot be asked for the lists. */
export function listsUnavailablePage(notice: Html): Html {
  return setupPage(
    'choose-list',
    html`${notice}<a class="btn btn-primary" href="/setup">Try again</a>`,
  );
}
