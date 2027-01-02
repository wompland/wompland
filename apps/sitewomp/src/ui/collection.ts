import { html } from 'hono/html';

import { POST_KINDS } from '../content/post-kinds.ts';
import type { Collection } from '../site-config.ts';
import type { Site, SiteName } from '../site.ts';
import {
  collectionLabel,
  collectionPath,
  heading,
  hostingPath,
  newLabel,
  settingsPath,
  sitePath,
  siteLayout,
  type ShownSite,
} from './admin.ts';
import { entryRow, type EntrySummary } from './entry-summary.ts';
import { pageHeading } from './heading.ts';
import { icon } from './icons.ts';
import { pageLayout, type Html } from './layout.ts';
import { notice } from './notice.ts';
import { waiting } from './waiting.ts';

export const entryPath = (site: SiteName, collection: string, entry: string) =>
  `${collectionPath(site, collection)}/entries/${encodeURIComponent(entry)}`;

export const VIEWS = ['all', 'published', 'draft', 'scheduled', 'unlisted', 'trash'] as const;
export type View = (typeof VIEWS)[number];
const VIEW_LABELS: Record<View, string> = {
  all: 'All',
  published: 'Published',
  draft: 'Drafts',
  scheduled: 'Scheduled',
  unlisted: 'Unlisted',
  trash: 'Trash',
};

export interface ListFilter {
  view: View;
  /** Words that have to be in it. */
  words: string;
  kind: string;
  tag: string;
  page: number;
}

export interface ShownList {
  name: string;
  collection: Collection;
  filter: ListFilter;
  /** How many there are in each view. */
  counts: Record<View, number>;
  /** Those of this page. */
  entries: EntrySummary[];
  pages: number;
  timeZone: string;
  problem?: string | undefined;
}

export function collectionPage(shown: ShownSite, list: ShownList): Html {
  const { name, collection, problem, entries, filter } = list;
  const path = collectionPath(shown.site.name, name);
  const label = collectionLabel(name, collection);
  const isTrash = filter.view === 'trash';
  const add = html`<a class="btn btn-primary" href="${path}/new"
    >${icon('plus')} ${newLabel(collection)}</a
  >`;
  return siteLayout(
    { shown, place: { collection: name }, title: label },
    html`${heading(label, add)} ${problem === undefined ? '' : notice(problem)} ${views(path, list)}
      ${search(path, list)} ${entries.length === 0 ? nothing(list) : ''}
      <ul>
        ${entries.map((entry) =>
          entryRow(
            entry,
            isTrash ? `${path}?view=trash` : entryPath(shown.site.name, name, entry.name),
            list.timeZone,
            isTrash ? trashActions(path, entry) : undefined,
          ),
        )}
      </ul>
      ${pager(path, list)}`,
  );
}

function views(path: string, { counts, filter }: ShownList): Html | string {
  const shown = VIEWS.filter((view) => counts[view] > 0 || view === 'all' || view === filter.view);
  if (shown.length === 1) return '';
  return html`<nav class="tabs tabs-border mb-4 flex-nowrap overflow-x-auto" aria-label="Status">
    ${shown.map((view) => {
      const isHere = view === filter.view;
      return html`<a
        class="tab ${isHere ? 'tab-active font-bold' : ''} gap-2 whitespace-nowrap"
        href="${path}${view === 'all' ? '' : `?view=${view}`}"
        ${isHere ? html`aria-current="page"` : ''}
        >${VIEW_LABELS[view]} <span class="tabular-nums">${counts[view]}</span></a
      >`;
    })}
  </nav>`;
}

function search(path: string, { collection, filter }: ShownList): Html {
  const kinds = html`<select class="select w-auto" name="kind" aria-label="Kind" data-submits>
    <option value="">Every kind</option>
    ${POST_KINDS.map(
      ({ id, label }) =>
        html`<option value="${id}" ${id === filter.kind ? 'selected' : ''}>${label}</option>`,
    )}
  </select>`;
  return html`<form class="mb-4 flex flex-wrap gap-3" method="get" action="${path}">
    ${filter.view === 'all' ? '' : html`<input type="hidden" name="view" value="${filter.view}" />`}
    ${filter.tag === '' ? '' : html`<input type="hidden" name="tag" value="${filter.tag}" />`}
    <label class="input min-w-48 flex-1">
      ${icon('search', 'h-4 w-4')}
      <span class="sr-only">Search</span>
      <input type="search" name="q" value="${filter.words}" placeholder="Search" />
    </label>
    ${collection.type === 'posts' ? kinds : ''}
    <button class="btn btn-outline border-base-content" type="submit">Search</button>
  </form>`;
}

function nothing({ filter, counts, collection }: ShownList): Html {
  if (counts.all > 0 || filter.view === 'trash') {
    return html`<p class="py-6 text-(--muted)">Nothing here matches.</p>`;
  }
  return html`<p class="py-6 text-(--muted)">
    Nothing here yet. ${newLabel(collection)} makes the first file in
    <code class="font-mono">${collection.folder}</code>.
  </p>`;
}

function trashActions(path: string, { name, version }: EntrySummary): Html {
  const address = `${path}/trash/${encodeURIComponent(name)}`;
  return html`<div class="text-base-content flex gap-5">
    <form method="post" action="${address}/restore">
      <input type="hidden" name="version" value="${version}" />
      <button class="link text-small py-1" type="submit">Restore</button>
    </form>
    <a class="link text-small py-1" href="${address}/delete">Delete</a>
  </div>`;
}

/** Asks before an entry leaves the trash for good. */
export function deletePage(
  shown: ShownSite,
  collection: string,
  { name, title, version }: EntrySummary,
): Html {
  const path = collectionPath(shown.site.name, collection);
  return siteLayout(
    { shown, place: { collection }, title: 'Delete this entry?' },
    html`${heading('Delete this entry?')}
      <p class="mb-4 font-bold">${title}</p>
      <p class="mb-6">You cannot undo this here. The repository keeps what was live.</p>
      <form
        class="flex gap-2"
        method="post"
        action="${path}/trash/${encodeURIComponent(name)}/delete"
      >
        <input type="hidden" name="version" value="${version}" />
        <button class="btn btn-error" type="submit">Delete entry</button>
        <a class="btn btn-ghost" href="${path}?view=trash">Cancel</a>
      </form>`,
  );
}

function pager(path: string, { filter, pages }: ShownList): Html | string {
  if (pages <= 1) return '';
  const { view, words, kind, tag, page } = filter;
  const to = (number: number, label: string) => {
    const query = new URLSearchParams({ view, q: words, kind, tag, page: String(number) });
    return html`<a class="btn btn-sm btn-outline border-base-content" href="${path}?${query}"
      >${label}</a
    >`;
  };
  return html`<nav class="mt-6 flex items-center gap-4" aria-label="Pages">
    ${page > 1 ? to(page - 1, 'Newer') : ''}
    <span class="text-small text-(--muted)">Page ${page} of ${pages}</span>
    ${page < pages ? to(page + 1, 'Older') : ''}
  </nav>`;
}

/** For a site with something in its files that stops the admin, such as a folder that is a file. */
export function unreadablePage(site: Site, problem: string): Html {
  return pageLayout(
    site.name,
    html`<p class="mb-3">
        <a class="link text-small" href="${sitePath(site.name)}">${site.name}</a>
      </p>
      ${pageHeading(site.name)} ${notice(problem)}
      <p>
        See what the site says about its folders in the
        <a class="link link-primary" href="${settingsPath(site.name)}/content">settings</a>, or look
        at its <a class="link link-primary" href="${hostingPath(site.name)}">hosting</a>.
      </p>`,
  );
}

/** Stands in for the content of a site after a restart, until the build that has the files is over. */
export function publishingPage(site: Site): Html {
  return pageLayout(
    site.name,
    html`<p class="mb-3">
        <a class="link text-small" href="${sitePath(site.name)}">${site.name}</a>
      </p>
      ${pageHeading(site.name)} ${waiting('Putting the site live…')}`,
    { isWaiting: true },
  );
}
