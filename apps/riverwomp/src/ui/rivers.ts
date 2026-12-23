import type { RiverListReading } from '@wompland/domain';
import { html } from 'hono/html';

import type { ShownRiver } from '../http/shown-river.ts';
import { personPath } from '../river-path.ts';
import type { IsoDate } from '../types.ts';
import { pageLayout, type Html } from './layout.ts';
import { timeAgo } from './time-ago.ts';

/** One of the person's own rivers, with how its OPML list is doing. */
export interface OwnRiver extends ShownRiver {
  id: string;
  /** The name of the womp that made it for the person, if one did. */
  madeBy: string | undefined;
  feedCount: number;
  whenChecked: IsoDate | null;
  /** Whether the list is the person's own private one, so that the river cannot be public. */
  hasPrivateList: boolean;
}

/** What its owner has to know when RiverWomp could not read a river's list. */
export function readingProblem(reading: RiverListReading): Html | '' {
  if (reading.state === 'read' || reading.state === 'unread') return '';
  return html`<p class="text-small text-error">${reading.message}</p>`;
}

/** Everything the signed-in person follows. */
export function ownRiversPage(publicName: string, rivers: OwnRiver[], now: Date): Html {
  return pageLayout(
    { title: 'Your rivers' },
    html`<div class="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 class="text-h2 md:text-h1 font-bold tracking-tight">Your rivers</h1>
        <a class="btn btn-primary" href="/rivers/new">Add river</a>
      </div>
      ${rivers.length === 0 ? emptyState() : riverList(publicName, rivers, now)}`,
  );
}

function emptyState(): Html {
  return html`<div class="border-base-content flex flex-col gap-3 border-2 p-6">
    <h2 class="text-h3 font-bold">Nothing to read yet</h2>
    <p>
      A river shows the newest posts from every feed in an OPML list, on one public page. Add the
      address of a list, such as a blogroll you publish or one you like.
    </p>
  </div>`;
}

function riverList(publicName: string, rivers: OwnRiver[], now: Date): Html {
  return html`<p class="text-small mb-4">${whoCanSee(publicName, rivers)}</p>
    <ul class="border-base-content divide-base-content divide-y-2 border-y-2">
      ${rivers.map((river) => riverEntry(river, now))}
    </ul>`;
}

function whoCanSee(publicName: string, rivers: OwnRiver[]): Html {
  if (rivers.every((river) => river.isPrivate)) return html`Only you can see these.`;
  const path = personPath(publicName);
  const which = rivers.some((river) => river.isPrivate) ? 'those that are not private' : 'these';
  return html`Anyone can see ${which} at your public page,
    <a class="link" href="${path}">${path}</a>`;
}

function riverEntry(river: OwnRiver, now: Date): Html {
  return html`<li class="flex flex-wrap items-start justify-between gap-4 py-4">
    <div class="flex min-w-0 flex-1 basis-64 flex-col gap-1">
      <h2 class="text-h3 font-bold">
        <a class="link link-primary" href="${river.path}">${river.title}</a>
      </h2>
      <p class="text-small">
        <a class="link font-mono" href="${river.opmlUrl}">${river.opmlUrl}</a>
      </p>
      ${useNote(river)}
      <p class="text-small text-(--muted)">${listStatus(river, now)}</p>
      ${readingProblem(river.reading)}
    </div>
    <div class="flex flex-wrap gap-2">
      ${actionLink('Blogroll', `${river.path}blogroll`, river.title)}
      ${actionLink('Edit', `/rivers/${river.id}/edit`, river.title)}
      ${actionLink('Delete', `/rivers/${river.id}/delete`, river.title, 'btn-error')}
    </div>
  </li>`;
}

/** Such as "Private, used by ReaderWomp". */
function useNote({ isPrivate, hasPrivateList, madeBy }: OwnRiver): Html | '' {
  if (!isPrivate && madeBy === undefined) return '';
  const usedBy = madeBy === undefined ? '' : `${isPrivate ? ', u' : 'U'}sed by ${madeBy}`;
  const why = hasPrivateList
    ? html`<p class="text-small">
        Its list is private in OpmlWomp, so only you can see the river.
      </p>`
    : '';
  return html`<p class="text-small font-semibold">${isPrivate ? 'Private' : ''}${usedBy}</p>
    ${why}`;
}

function listStatus({ feedCount, whenChecked }: OwnRiver, now: Date): Html {
  if (whenChecked === null) return html`Not checked yet`;
  const feeds = feedCount === 1 ? '1 feed' : `${feedCount.toLocaleString('en-US')} feeds`;
  return html`${feeds}, checked
    <time datetime="${whenChecked}">${timeAgo(whenChecked, now)}</time>`;
}

/** `riverTitle` tells apart the links of each river for people who hear them. */
function actionLink(label: string, href: string, riverTitle: string, style = ''): Html {
  return html`<a
    class="btn btn-sm btn-outline ${style || 'border-base-content'}"
    href="${href}"
    aria-label="${label}: ${riverTitle}"
    >${label}</a
  >`;
}

/** Asks before deleting. */
export function deleteRiverPage(river: OwnRiver): Html {
  return pageLayout(
    { title: 'Delete river' },
    html`<h1 class="text-h2 mb-4 font-bold tracking-tight">Delete ${river.title}?</h1>
      <p class="mb-6">
        Its pages and files at <span class="font-mono">${river.path}</span> stop working. Nothing
        happens to the OPML list itself.
        ${river.madeBy === undefined ? '' : `${river.madeBy} uses this river, and may show nothing for this list without it.`}
      </p>
      <form class="flex gap-2" method="post" action="/rivers/${river.id}/delete">
        <button class="btn btn-error" type="submit">Delete river</button>
        <a class="btn btn-ghost" href="/">Cancel</a>
      </form>`,
  );
}

/** A page that says one thing, such as an error. */
export function messagePage(title: string, message: string): Html {
  return pageLayout(
    { title },
    html`<h1 class="text-h2 mb-4 font-bold tracking-tight">${title}</h1>
      <p class="mb-6">${message}</p>
      <a class="btn btn-primary" href="/">Your rivers</a>`,
  );
}
