import type { ConnectProblem } from '@wompland/oidc-client';
import { html } from 'hono/html';

import type { ListsProblem } from '../opml-lists.ts';
import type { RiverProblem } from '../rivers.ts';
import type { Html } from './layout.ts';

/** Something the person should know before the rest of the page. */
export function notice(message: Html | string): Html {
  return html`<div class="border-warning mb-6 border-2 border-l-8 p-4" role="status">
    ${message}
  </div>`;
}

/** What is not allowed yet, and who can change that. */
export function notAllowedNotice(missing: string[], issuer: string): Html {
  return notice(
    html`<p class="font-semibold">AuthWomp does not let ReaderWomp do this yet:</p>
      <ul class="my-2 list-disc pl-6">
        ${missing.map((permission) => html`<li>${permission}</li>`)}
      </ul>
      <p>
        An admin of AuthWomp can approve it on ReaderWomp’s page at
        <a class="link" href="${issuer}/admin">${issuer}/admin</a>. Then connect again here. When
        that page does not offer it, AuthWomp, OpmlWomp or RiverWomp needs an update first, by
        whoever runs them.
      </p>`,
  );
}

const CONNECT_PROBLEM_TEXT: Record<Exclude<ConnectProblem, 'not-allowed'>, string> = {
  cancelled: 'You did not connect ReaderWomp, so nothing has changed.',
  'other-person':
    'You agreed at AuthWomp as someone other than the person signed in here, so nothing has changed. Sign out, sign in as the account you want, and connect again.',
  failed: 'AuthWomp could not finish the connection. Try again in a moment.',
};

export function connectProblemNotice(problem: Exclude<ConnectProblem, 'not-allowed'>): Html {
  return notice(CONNECT_PROBLEM_TEXT[problem]);
}

const LISTS_PROBLEM_TEXT: Record<ListsProblem, string> = {
  disconnected: 'ReaderWomp’s connection has ended. Connect it again to go on.',
  'not-allowed':
    'AuthWomp does not let ReaderWomp use OpmlWomp for you. An admin of AuthWomp can allow that, for ReaderWomp and for your account.',
  'no-such-list': 'That list is no longer in OpmlWomp.',
  'title-taken': 'You have another list whose address would be the same. Choose another name.',
  'title-refused':
    'OpmlWomp cannot use this name. Use a short one, with at least one letter from A to Z or a digit.',
  unavailable:
    'OpmlWomp did not give an answer. Try again in a moment. If that does not help, OpmlWomp may need an update, by whoever runs it.',
};

export function listsProblemText(problem: ListsProblem): string {
  return LISTS_PROBLEM_TEXT[problem];
}

const RIVER_PROBLEM_TEXT: Record<RiverProblem, string> = {
  disconnected: LISTS_PROBLEM_TEXT.disconnected,
  'not-allowed':
    'AuthWomp does not let ReaderWomp use RiverWomp for you. An admin of AuthWomp can allow that, for ReaderWomp and for your account.',
  'no-such-river':
    'RiverWomp does not have the river that reads your list, or it needs an update, by whoever runs it.',
  unavailable: 'RiverWomp did not give an answer. ReaderWomp tries again every few minutes.',
};

export function riverProblemText(problem: RiverProblem): string {
  return RIVER_PROBLEM_TEXT[problem];
}
