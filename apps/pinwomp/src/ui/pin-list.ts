import { html } from 'hono/html';

import type { PinPage } from '../db/pins.ts';
import {
  pinQueryParams,
  pinQueryString,
  SHOWS,
  SORTS,
  VIEWS,
  type PinQuery,
  type Show,
  type Sort,
  type View,
} from '../pin-query.ts';
import type { Pin, Shelf } from '../pin.ts';
import { choiceButtons } from './choice-buttons.ts';
import { countPins } from './counts.ts';
import { pageLayout, type Html } from './layout.ts';

export interface PinListProps {
  shelf: Shelf;
  query: PinQuery;
  found: PinPage;
  /** Tags that the search could have meant. */
  matchingTags: string[];
  /** What the person just did. */
  notice: string | undefined;
}

/** The address of the same list but for `change`, from its first page on. */
type Changed = (change: Partial<PinQuery>) => string;

const HEADINGS: Record<Shelf, string> = { pins: 'Your pins', private: 'Private pins' };
const SHOW_NAMES: Record<Show, string> = { all: 'All', unread: 'To read', read: 'Read' };
const SORT_NAMES: Record<Sort, string> = {
  newest: 'Newest',
  oldest: 'Oldest',
  'a-z': 'A–Z',
  'z-a': 'Z–A',
};
const VIEW_NAMES: Record<View, string> = { expanded: 'Expanded', compact: 'Compact' };

export function pinListPage({ shelf, query, found, matchingTags, notice }: PinListProps): Html {
  const changed: Changed = (change) =>
    `/${shelf}${pinQueryString({ ...query, page: 1, ...change })}`;
  return pageLayout(
    { title: HEADINGS[shelf], section: shelf, notice },
    html`<div class="mb-6 flex flex-wrap items-baseline justify-between gap-4">
        <h1 class="text-h2 md:text-h1 font-bold tracking-tight">${HEADINGS[shelf]}</h1>
        <p class="text-small text-(--muted)">${countPins(found.total)}</p>
      </div>
      ${searchForm(shelf, query)} ${activeFilters(query, changed)}
      ${matchingTagsRow(matchingTags, changed)}
      <div class="text-small mb-6 flex flex-wrap items-center justify-between gap-3">
        ${choiceButtons(
          'Show',
          SHOWS.map((show) => ({
            name: SHOW_NAMES[show],
            address: changed({ show }),
            isCurrent: show === query.show,
          })),
        )}
        ${found.pins.length === 0 ? '' : sortAndViewMenu(query, changed)}
      </div>
      ${
        found.pins.length === 0
          ? emptyNote(shelf, query)
          : html`<ul class="border-base-content border-t-2">
              ${found.pins.map((pin) => pinItem(pin, shelf, query, changed))}
            </ul>`
      }
      ${pagination(found, changed)}`,
  );
}

function searchForm(shelf: Shelf, query: PinQuery): Html {
  const kept = pinQueryParams({ ...query, search: undefined, page: 1 });
  return html`<form class="join mb-4 flex" method="get" action="/${shelf}" role="search">
    <input
      class="input join-item border-base-content placeholder:text-(--muted) min-w-0 flex-1"
      type="search"
      name="search"
      aria-label="Search your pins"
      placeholder="Search"
      value="${query.search ?? ''}"
    />
    <button class="btn btn-outline join-item border-base-content" type="submit">Search</button>
    ${kept.map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}" />`)}
  </form>`;
}

function activeFilters({ search, tag, untagged }: PinQuery, changed: Changed): Html {
  const filters = [
    ...(search === undefined
      ? []
      : [{ text: `Search: ${search}`, without: changed({ search: undefined }) }]),
    ...(tag === undefined ? [] : [{ text: `Tag: ${tag}`, without: changed({ tag: undefined }) }]),
    ...(untagged ? [{ text: 'Untagged', without: changed({ untagged: false }) }] : []),
  ];
  if (filters.length === 0) return html``;
  return html`<ul class="text-small mb-4 flex flex-wrap gap-2">
    ${filters.map(
      ({ text, without }) =>
        html`<li>
          <a
            class="btn btn-sm text-small border-base-content bg-base-200 font-normal"
            href="${without}"
            aria-label="Remove ${text}"
            >${text} <span aria-hidden="true">×</span></a
          >
        </li>`,
    )}
  </ul>`;
}

function matchingTagsRow(tags: string[], changed: Changed): Html {
  if (tags.length === 0) return html``;
  return html`<p class="text-small mb-4 flex flex-wrap gap-x-4 gap-y-1">
    <span class="font-semibold">Matching tags:</span>
    ${tags.map((tag) => tagLink(tag, changed))}
  </p>`;
}

/** The pins with a tag, whatever was searched for. */
const tagLink = (tag: string, changed: Changed): Html =>
  html`<a class="link" href="${changed({ tag, search: undefined, untagged: false })}">${tag}</a>`;

/**
 * A menu with the order of the list and how much of each pin it shows. The browser closes it on
 * Escape or a click elsewhere.
 */
const sortAndViewMenu = ({ sort, view }: PinQuery, changed: Changed): Html =>
  html`<button
      type="button"
      class="btn btn-sm btn-outline text-small border-base-content ml-auto font-normal [anchor-name:--sort-and-view]"
      popovertarget="sort-and-view"
    >
      Sort and view
      <svg viewBox="0 0 12 12" class="h-3 w-3 fill-none stroke-current stroke-2" aria-hidden="true">
        <path d="M2 4l4 4 4-4" />
      </svg>
    </button>
    <div
      id="sort-and-view"
      popover="auto"
      class="dropdown dropdown-end border-base-content bg-base-100 text-base-content mt-1 border-2 p-4 [position-anchor:--sort-and-view]"
    >
      <div class="flex gap-10">
        ${choices('Sort', SORTS, SORT_NAMES, sort, (to) => changed({ sort: to }))}
        ${choices('View', VIEWS, VIEW_NAMES, view, (to) => changed({ view: to }))}
      </div>
    </div>`;

function choices<Choice extends string>(
  label: string,
  all: readonly Choice[],
  names: Record<Choice, string>,
  current: Choice,
  addressOf: (choice: Choice) => string,
): Html {
  return html`<div>
    <span class="text-(--muted)" id="choose-${label}">${label}</span>
    <ul class="mt-1" aria-labelledby="choose-${label}">
      ${all.map(
        (choice) =>
          html`<li>
            <a
              class="link link-hover block py-1 aria-[current]:font-bold aria-[current]:underline"
              href="${addressOf(choice)}"
              ${choice === current ? html`aria-current="true"` : ''}
              >${names[choice]}</a
            >
          </li>`,
      )}
    </ul>
  </div>`;
}

function emptyNote(shelf: Shelf, { search, tag, untagged, show }: PinQuery): Html {
  if (search !== undefined || tag !== undefined || untagged || show !== 'all') {
    return html`<p>
      No pins here match. <a class="link link-primary" href="/${shelf}">Show all pins</a>
    </p>`;
  }
  if (shelf === 'private') {
    return html`<p>
      Nothing here yet. A pin that you make private shows only on this page, and not among your
      other pins, in exports or to agents.
    </p>`;
  }
  return html`<p>
    Nothing here yet. <a class="link link-primary" href="/pins/new">Add a pin</a>, or
    <a class="link link-primary" href="/tools">bring yours from Pinboard</a>.
  </p>`;
}

function pinItem(pin: Pin, shelf: Shelf, query: PinQuery, changed: Changed): Html {
  const address = `/${shelf}/${pin.id}`;
  const back = pinQueryString(query);
  const isExpanded = query.view === 'expanded';
  return html`<li
    class="border-base-content flex flex-col gap-1 border-b-2 ${isExpanded ? 'py-4' : 'text-small py-2'}"
  >
    <div class="flex items-start justify-between gap-4">
      <h2 class="font-bold">
        <a class="link link-primary" href="${pin.url}" rel="noreferrer">${pin.title}</a>
      </h2>
      ${pin.readLater ? html`<span class="badge border-base-content shrink-0 ${isExpanded ? 'mt-1' : ''}">To read</span>` : ''}
    </div>
    ${isExpanded ? html`<p class="text-label truncate text-(--muted)">${pin.url}</p>` : ''}
    ${
      isExpanded && pin.description !== ''
        ? html`<p class="text-small whitespace-pre-line">${pin.description}</p>`
        : ''
    }
    <div class="text-small flex flex-wrap items-start gap-x-4 gap-y-2 sm:flex-nowrap">
      ${
        pin.tags.length === 0
          ? ''
          : html`<div class="flex min-w-0 basis-full flex-wrap gap-x-4 gap-y-1 sm:basis-auto">
              ${pin.tags.map((tag) => tagLink(tag, changed))}
            </div>`
      }
      <time class="shrink-0 text-(--muted) sm:order-first" datetime="${pin.createdAt}"
        >${dateOf(pin)}</time
      >
      <div class="ml-auto flex shrink-0 gap-x-5">
        ${
          pin.readLater
            ? html`<form method="post" action="${address}/read${back}">
                <button
                  class="link -my-2 py-2"
                  type="submit"
                  aria-label="Mark as read: ${pin.title}"
                >
                  Mark as read
                </button>
              </form>`
            : ''
        }
        <a class="link -my-2 py-2" href="${address}/edit${back}" aria-label="Edit ${pin.title}"
          >Edit</a
        >
        <a class="link -my-2 py-2" href="${address}/delete${back}" aria-label="Delete ${pin.title}"
          >Delete</a
        >
      </div>
    </div>
  </li>`;
}

const DATE = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const dateOf = ({ createdAt }: Pin) => DATE.format(new Date(createdAt));

function pagination({ page, pageCount }: PinPage, changed: Changed): Html {
  if (pageCount === 1) return html``;
  const step = (to: number, name: string) =>
    to < 1 || to > pageCount
      ? html`<span></span>`
      : html`<a
          class="btn btn-sm btn-outline text-small border-base-content"
          href="${changed({ page: to })}"
          >${name}</a
        >`;
  return html`<nav class="mt-6 flex items-center justify-between gap-4" aria-label="Pages">
    ${step(page - 1, 'Previous')}
    <span class="text-small">Page ${page} of ${pageCount}</span>
    ${step(page + 1, 'Next')}
  </nav>`;
}
