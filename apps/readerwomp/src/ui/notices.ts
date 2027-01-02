import type { ConnectProblem } from '@wompland/oidc-client';
import { html } from 'hono/html';

import type { ListsProblem } from '../opml-lists.ts';
import type { RiverProblem } from '../rivers.ts';
import type { Html } from './layout.ts';

/** Something the person should know before the rest of the page. */
export function notice(message: Html | string): Html {
  return html`<div class="alert alert-warning mb-6" role="status">
    <div class="min-w-0">${message}</div>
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
        <a class="link" href="${issuer}/admin">${issuer}/admin</a>. Then try again here. When that
        page does not offer it, AuthWomp, OpmlWomp or RiverWomp needs an update first, by whoever
        runs them.
      </p>`,
  );
}

/** The problems that say nothing about what is allowed. */
export type ConnectFailure = Exclude<ConnectProblem, 'not-allowed' | 'needs-person'>;

const CONNECT_PROBLEM_TEXT: Record<ConnectFailure, string> = {
  cancelled: 'You did not connect ReaderWomp, so nothing has changed.',
  'other-person':
    'You are signed in to AuthWomp as someone other than the person signed in here, so nothing has changed. Sign out, and sign in as the account you want.',
  failed:
    'ReaderWomp could not get access to OpmlWomp and RiverWomp from AuthWomp. Try again in a moment.',
};

export function connectProblemNotice(problem: ConnectFailure): Html {
  return notice(CONNECT_PROBLEM_TEXT[problem]);
}

const LISTS_PROBLEM_TEXT: Record<ListsProblem, string> = {
  disconnected: 'ReaderWomp’s connection has ended.',
  'not-allowed':
    'AuthWomp does not let ReaderWomp use OpmlWomp for you. An admin of AuthWomp can allow that, for ReaderWomp and for your account.',
  'no-such-list': 'That list is no longer in OpmlWomp.',
  'title-taken': 'You have another list whose address would be the same. Choose another name.',
  'title-refused':
    'OpmlWomp cannot use this name. Use a short one, with at least one letter from A to Z or a digit.',
  'cannot-share':
    'Your list is private, and OpmlWomp does not know RiverWomp, so it cannot let RiverWomp read the list. Whoever runs OpmlWomp has to put RiverWomp’s client id in its settings, as RIVERWOMP_CLIENT_ID.',
  unavailable:
    'OpmlWomp did not give an answer. Try again in a moment. If that does not help, OpmlWomp may need an update, by whoever runs it.',
};

export function listsProblemText(problem: ListsProblem): string {
  return LISTS_PROBLEM_TEXT[problem];
}

/** After unlinking a list whose river ReaderWomp could not remove. */
export function riverLeftNotice(riverWompUrl: string): Html {
  return notice(
    html`Your list is unlinked. RiverWomp did not remove the private river that ReaderWomp made for
      it, so that is still there. Only you can see it, and you can remove it in
      <a class="link" href="${riverWompUrl}">RiverWomp</a>. If you link the list again, ReaderWomp
      uses it again.`,
  );
}

const RIVER_PROBLEM_TEXT: Record<RiverProblem, string> = {
  disconnected: LISTS_PROBLEM_TEXT.disconnected,
  'not-allowed':
    'AuthWomp does not let ReaderWomp use RiverWomp for you. An admin of AuthWomp can allow that, for ReaderWomp and for your account.',
  'no-such-river':
    'RiverWomp no longer has the river that reads your list, so no new posts come. ReaderWomp can have it made again.',
  outdated: 'RiverWomp can’t give posts yet. It needs an update first, by whoever runs it.',
  unavailable: 'RiverWomp did not give an answer.',
};

/** RiverWomp has the river, and could not read the list for it. `why` is in its words. */
export function listUnreadNotice(why: string, issuer: string): Html {
  return notice(
    html`<p class="font-semibold">RiverWomp follows your list, but cannot read it.</p>
      <p class="my-2">${why}</p>
      <p>
        Try again in a moment. If a private list stays like this, an admin has to check two things.
        RiverWomp’s page at <a class="link" href="${issuer}/admin">${issuer}/admin</a> has to allow
        it to read the lists that are shared with it. And RIVERWOMP_CLIENT_ID in OpmlWomp’s settings
        has to be the client id on that page.
      </p>`,
  );
}

export function riverProblemText(problem: RiverProblem): string {
  return RIVER_PROBLEM_TEXT[problem];
}
