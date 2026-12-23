import { html } from 'hono/html';

import type { ListSummary } from '../opml-lists.ts';
import { countFeeds } from './counts.ts';
import { pageHeading } from './heading.ts';
import { pageLayout, type Html } from './layout.ts';
import { listsProblemText, notice } from './notices.ts';
import type { ListState } from './settings.ts';

/** Where a person lands after setup, while no river reads their list. */
export function waitingPage(list: ListState, opmlWompUrl: string): Html {
  return pageLayout(
    'Your reader',
    html`${pageHeading('ReaderWomp is set up')}
      ${'problem' in list ? notice(listsProblemText(list.problem)) : following(list, opmlWompUrl)}
      <p class="mb-8">
        Posts will show here once ReaderWomp can fetch them. It cannot do that yet.
      </p>
      <a class="btn btn-outline" href="/settings">Settings</a>`,
  );
}

function following({ id, title, feedCount }: ListSummary, opmlWompUrl: string): Html {
  return html`<p class="mb-4">
    You read the list
    <a class="link font-semibold" href="${opmlWompUrl}/lists/${id}">${title}</a>, which has
    ${countFeeds(feedCount)}.
  </p>`;
}
