import { html } from 'hono/html';

import type { ListSummary } from '../opml-lists.ts';
import { countFeeds } from './counts.ts';
import { pageHeading } from './heading.ts';
import { pageLayout, type Html } from './layout.ts';
import type { ListState } from './settings.ts';
import { listProblem, syncStatus, type SyncStatusProps } from './sync-status.ts';

export interface ReaderPageProps {
  list: ListState;
  /** Undefined while no river reads the list. */
  sync: SyncStatusProps | undefined;
  opmlWompUrl: string;
}

/** Where a person lands after setup, until ReaderWomp can show posts. */
export function readerPage({ list, sync, opmlWompUrl }: ReaderPageProps): Html {
  return pageLayout(
    'Your reader',
    html`${pageHeading('ReaderWomp is set up')}
      ${'problem' in list ? listProblem(list.problem, sync) : following(list, opmlWompUrl)}
      ${sync === undefined ? noPostsYet() : syncing(sync)}
      <a class="btn btn-outline" href="/settings">Settings</a>`,
  );
}

function noPostsYet(): Html {
  return html`<p class="mb-8">
    Posts will show here once ReaderWomp can fetch them. It cannot do that yet.
  </p>`;
}

function syncing(sync: SyncStatusProps): Html {
  return html`${syncStatus(sync)}
    <p class="mb-8">This page cannot show the posts yet.</p>
    <form class="mb-8" method="post" action="/refresh">
      <button class="btn btn-primary" type="submit">Refresh</button>
    </form>`;
}

function following({ id, title, feedCount }: ListSummary, opmlWompUrl: string): Html {
  return html`<p class="mb-4">
    You read the list
    <a class="link font-semibold" href="${opmlWompUrl}/lists/${id}">${title}</a>, which has
    ${countFeeds(feedCount)}.
  </p>`;
}
