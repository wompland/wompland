import { html } from 'hono/html';

import { isPicture, type MediaFile } from '../content/media.ts';
import type { Media } from '../site-config.ts';
import { heading, mediaPath, siteLayout, type ShownSite } from './admin.ts';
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

export function shownFile({ site }: ShownSite, { folder }: Media, file: MediaFile): ShownFile {
  const name = file.path.slice(folder.length + 1);
  const preview = `${mediaPath(site.name)}/files/${name.split('/').map(encodeURIComponent).join('/')}`;
  return { address: file.address, name, ...(isPicture(file.path) && { preview }) };
}

export interface MediaPageProps {
  media: Media;
  files: MediaFile[];
  problem?: string | undefined;
}

export function mediaPage(shown: ShownSite, { media, files, problem }: MediaPageProps): Html {
  const path = mediaPath(shown.site.name);
  return siteLayout(
    { shown, place: 'media', title: 'Media' },
    html`${heading('Media')} ${problem === undefined ? '' : notice(problem)}
      <form
        class="border-base-content bg-base-200 mb-8 flex flex-wrap items-center gap-4 border-2 border-dashed p-6"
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
          Large photos get smaller before they are sent, and lose the place where they were taken.
        </p>
      </form>
      ${
        files.length === 0
          ? html`<p class="text-(--muted)">
              Nothing here yet. Files go to <code class="font-mono">${media.folder}</code>.
            </p>`
          : html`<ul class="grid grid-cols-2 gap-5 sm:grid-cols-3 xl:grid-cols-4">
              ${files.map((file) => tile(path, shownFile(shown, media, file), file.size))}
            </ul>`
      }`,
  );
}

function tile(path: string, { address, preview, name }: ShownFile, size: number): Html {
  return html`<li class="flex min-w-0 flex-col gap-2">
    ${
      preview === undefined
        ? html`<div class="bg-base-200 grid aspect-square place-items-center">
            ${icon('article', 'h-10 w-10')}
          </div>`
        : html`<img
            class="bg-base-200 aspect-square w-full object-cover"
            src="${preview}"
            alt=""
            loading="lazy"
          />`
    }
    <p class="text-label truncate" title="${name}">${name}</p>
    <div class="text-label flex flex-wrap items-center gap-2 text-(--muted)">
      <span class="w-full tabular-nums sm:w-auto">${sizeText(size)}</span>
      <button
        class="btn btn-xs btn-outline border-base-content sm:ml-auto"
        type="button"
        data-copy="${address}"
        hidden
      >
        Copy address
      </button>
      <details class="dropdown dropdown-end">
        <summary class="btn btn-xs btn-ghost" aria-label="Delete ${name}">Delete</summary>
        <form
          class="dropdown-content border-base-content bg-base-100 z-10 w-56 border-2 p-3"
          method="post"
          action="${path}/delete"
        >
          <input type="hidden" name="name" value="${name}" />
          <p class="text-small text-base-content mb-3">Pages that show it lose it.</p>
          <button class="btn btn-sm btn-error" type="submit">Delete the file</button>
        </form>
      </details>
    </div>
  </li>`;
}

function sizeText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
