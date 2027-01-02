import { html } from 'hono/html';

import { extname } from 'node:path';

import { inAddress, isPicture, type MediaFile } from '../content/media.ts';
import type { Media } from '../site-config.ts';
import { heading, mediaPath, siteLayout, type ShownSite } from './admin.ts';
import { disclosure } from './disclosure.ts';
import { entryRow, type EntrySummary } from './entry-summary.ts';
import { icon } from './icons.ts';
import type { Html } from './layout.ts';
import { notice } from './notice.ts';

/** What the script shows in the list to choose from, and after an upload. */
export interface ShownFile {
  address: string;
  /** Where the admin has it, also before it is live. Undefined for a file that is no picture. */
  preview?: string;
  name: string;
}

const fileNameOf = (name: string) => name.slice(name.lastIndexOf('/') + 1);

export function shownFile({ site }: ShownSite, { folder }: Media, file: MediaFile): ShownFile {
  const name = file.path.slice(folder.length + 1);
  const preview = `${mediaPath(site.name)}/files/${inAddress(name)}`;
  return { address: file.address, name, ...(isPicture(file.path) && { preview }) };
}

export const MEDIA_VIEWS = ['all', 'pictures', 'others'] as const;
export type MediaView = (typeof MEDIA_VIEWS)[number];
const VIEW_LABELS: Record<MediaView, string> = {
  all: 'All',
  pictures: 'Pictures',
  others: 'Other files',
};

export interface MediaFilter {
  view: MediaView;
  /** What has to be in the name. */
  words: string;
}

export interface MediaPageProps {
  media: Media;
  files: MediaFile[];
  filter?: MediaFilter;
  problem?: string | undefined;
}

export function mediaPage(shown: ShownSite, props: MediaPageProps): Html {
  const { media, files, filter = { view: 'all', words: '' }, problem } = props;
  const path = mediaPath(shown.site.name);
  const all = files.map((file) => ({ ...shownFile(shown, media, file), size: file.size }));
  const words = filter.words.toLowerCase();
  const matching = all.filter(({ name }) => name.toLowerCase().includes(words));
  const inView = {
    all: matching,
    pictures: matching.filter(({ preview }) => preview !== undefined),
    others: matching.filter(({ preview }) => preview === undefined),
  };
  const found = inView[filter.view];
  return siteLayout(
    { shown, place: 'media', title: 'Media' },
    html`${heading('Media')} ${problem === undefined ? '' : notice(problem)} ${uploadForm(path)}
    ${
      all.length === 0
        ? html`<p class="text-(--muted)">
            Nothing here yet. Files go to <code class="font-mono">${media.folder}</code>.
          </p>`
        : html`${views(path, filter, inView)} ${search(path, filter)}
          ${
            found.length === 0
              ? html`<p class="py-6 text-(--muted)">
                  Nothing here matches.
                  <a class="link link-primary" href="${path}">Show all files</a>
                </p>`
              : html`<ul class="grid grid-cols-2 gap-5 sm:grid-cols-3 xl:grid-cols-4">
                  ${found.map((file) => tile(path, file))}
                </ul>`
          }`
    }`,
  );
}

function uploadForm(path: string): Html {
  return html`<form
    class="border-base-content bg-base-200 mb-8 flex flex-wrap items-center gap-4 border-2 border-dashed p-6 data-dropping:border-primary data-dropping:bg-base-300"
    method="post"
    action="${path}"
    enctype="multipart/form-data"
    data-upload
  >
    ${icon('photo', 'h-8 w-8')}
    <label class="flex min-w-56 flex-1 flex-col gap-1">
      <span class="font-bold">Add pictures and files</span>
      <input class="file-input w-full" type="file" name="file" multiple required />
    </label>
    <button class="btn btn-primary" type="submit">Upload</button>
    <p class="text-small w-full text-(--muted)" role="status" data-upload-status>
      Up to 20 MB at a time.
    </p>
  </form>`;
}

function views(path: string, filter: MediaFilter, inView: Record<MediaView, unknown[]>): Html {
  return html`<nav class="tabs tabs-border mb-4" aria-label="Type of file">
    ${MEDIA_VIEWS.map((view) => {
      const isHere = view === filter.view;
      const query = new URLSearchParams({ view, q: filter.words });
      return html`<a
        class="tab ${isHere ? 'tab-active font-bold' : ''} gap-2"
        href="${path}?${query}"
        ${isHere ? html`aria-current="page"` : ''}
        >${VIEW_LABELS[view]} <span class="tabular-nums">${inView[view].length}</span></a
      >`;
    })}
  </nav>`;
}

function search(path: string, { view, words }: MediaFilter): Html {
  return html`<form class="mb-6 flex gap-3" method="get" action="${path}">
    <input type="hidden" name="view" value="${view}" />
    <label class="input min-w-0 flex-1">
      ${icon('search', 'h-4 w-4')}
      <span class="sr-only">Search by name</span>
      <input type="search" name="q" value="${words}" placeholder="Search by name" />
    </label>
    <button class="btn btn-outline border-base-content" type="submit">Search</button>
  </form>`;
}

function tile(path: string, { preview, name, size }: ShownFile & { size: number }): Html {
  return html`<li class="min-w-0">
    <a class="group block outline-offset-4" href="${path}/about/${inAddress(name)}">
      ${
        preview === undefined
          ? html`<span class="bg-base-200 grid aspect-square place-items-center">
              ${icon('article', 'h-10 w-10')}
            </span>`
          : html`<img
              class="bg-base-200 group-hover:outline-base-content aspect-square w-full object-cover outline-2 outline-transparent"
              src="${preview}"
              alt=""
              loading="lazy"
            />`
      }
      <span class="text-label mt-2 block truncate font-semibold group-hover:underline"
        >${fileNameOf(name)}</span
      >
      <span class="text-label block text-(--muted) tabular-nums"
        >${[sizeText(size), name.slice(0, Math.max(0, name.lastIndexOf('/')))].filter(Boolean).join(' · ')}</span
      >
    </a>
  </li>`;
}

/** An entry that names a file, and its page. */
export interface MediaUse {
  path: string;
  entry: EntrySummary;
}

const MAX_USES = 50;

export interface MediaFilePageProps {
  media: Media;
  file: MediaFile;
  uses: MediaUse[];
  /** Whether every entry could be read to look for it. */
  isComplete: boolean;
  timeZone: string;
  /** The new name that it could not get, and why. */
  refused?: { problem: string; typed: string } | undefined;
}

/** One file: what it looks like, where it is used, and what a person can do with it. */
export function mediaFilePage(shown: ShownSite, props: MediaFilePageProps): Html {
  const { media, file } = props;
  const { name, address, preview } = shownFile(shown, media, file);
  const path = mediaPath(shown.site.name);
  // A bracket would end the address in the Markdown.
  const target = address.replaceAll('(', '%28').replaceAll(')', '%29');
  const markdown = preview === undefined ? `[${fileNameOf(name)}](${target})` : `![](${target})`;
  return siteLayout(
    { shown, place: 'media', title: name },
    html`<p class="mb-3"><a class="link text-small" href="${path}">Media</a></p>
      <h1 class="text-h2 md:text-h1 mb-6 font-bold tracking-tight">${name}</h1>
      <div class="grid items-start gap-8 xl:grid-cols-[minmax(0,1fr)_22rem]">
        ${
          preview === undefined
            ? html`<div class="bg-base-200 grid h-60 place-items-center">
                ${icon('article', 'h-16 w-16')}
              </div>`
            : html`<img
                class="bg-base-200 max-h-[70vh] w-full object-contain"
                src="${preview}"
                alt=""
              />`
        }
        <div class="min-w-0">
          <p class="text-small mb-5 text-(--muted) tabular-nums">${sizeText(file.size)}</p>
          ${copyable('Address', address)} ${copyable('Markdown', markdown)}
          <h2 class="text-h3 mt-8 mb-3 font-bold">Where it is used</h2>
          ${usesList(props)} ${renameForm(`${path}/rename`, name, props.refused)}
          ${disclosure(
            { title: 'Delete this file', isQuiet: true, style: 'mt-4' },
            html`<form method="post" action="${path}/delete">
              <input type="hidden" name="name" value="${name}" />
              <p class="text-small mb-3">Pages that show it lose it.</p>
              <button class="btn btn-sm btn-error" type="submit">Delete the file</button>
            </form>`,
          )}
        </div>
      </div>`,
  );
}

function renameForm(action: string, name: string, refused: MediaFilePageProps['refused']): Html {
  const ending = extname(name);
  const typed = refused?.typed ?? fileNameOf(name).slice(0, -ending.length);
  return disclosure(
    {
      title: 'Rename this file',
      isQuiet: true,
      isOpen: refused !== undefined,
      style: 'mt-8',
    },
    html`<form method="post" action="${action}">
      ${refused && notice(refused.problem)}
      <input type="hidden" name="name" value="${name}" />
      <label class="input w-full">
        <span class="sr-only">New name</span>
        <input type="text" name="new-name" value="${typed}" required autocomplete="off" />
        <span class="text-(--muted)">${ending}</span>
      </label>
      <p class="text-small my-3">
        Its address changes too. The entries and the settings that show it get the new one. Links on
        other sites and in the layouts of this one stop working.
      </p>
      <button class="btn btn-sm btn-outline border-base-content" type="submit">Rename</button>
    </form>`,
  );
}

function usesList({ uses, isComplete, timeZone }: MediaFilePageProps): Html {
  const note = (text: string) => html`<p class="text-small mt-3 text-(--muted)">${text}</p>`;
  const shown = uses.slice(0, MAX_USES);
  return html`${
    shown.length === 0
      ? ''
      : html`<ul class="border-base-content border-t-2">
          ${shown.map(({ entry, path }) => entryRow(entry, path, timeZone))}
        </ul>`
  }
  ${uses.length > shown.length ? note(`And ${uses.length - shown.length} more.`) : ''}
  ${isComplete ? '' : note('Some entries cannot be read now, and they can use it too.')}
  ${
    isComplete && uses.length === 0
      ? note('No entry shows it. The settings and the layouts of the site can still use it.')
      : ''
  }`;
}

function copyable(label: string, text: string): Html {
  return html`<div class="mb-4 flex items-end gap-2">
    <label class="flex min-w-0 flex-1 flex-col gap-1">
      <span class="caps-label">${label}</span>
      <input class="input text-small w-full font-mono" value="${text}" readonly />
    </label>
    <button class="btn btn-outline border-base-content" type="button" data-copy="${text}" hidden>
      Copy<span class="sr-only"> ${label}</span>
    </button>
    <span class="sr-only" role="status"></span>
  </div>`;
}

function sizeText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
