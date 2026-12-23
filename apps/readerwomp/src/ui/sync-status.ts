import { html } from 'hono/html';

import type { SyncState } from '../db/syncs.ts';
import type { ListsProblem } from '../opml-lists.ts';
import type { RiverProblem } from '../rivers.ts';
import type { Subscriptions } from '../posts.ts';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '../time.ts';
import { count, countFeeds } from './counts.ts';
import type { Html } from './layout.ts';
import { listsProblemText, notice, riverProblemText } from './notices.ts';

export interface SyncStatusProps {
  state: SyncState;
  subscriptions: Subscriptions;
  /** Whether the list is private and RiverWomp may not read it. */
  isListHidden: boolean;
  /** Why RiverWomp cannot read the person's list, as it puts it. */
  riverListError: string | null;
  /** Whether nothing is wrong and no post has come yet. */
  awaitsFirstPosts: boolean;
  now: Date;
}

/** What ReaderWomp has stored, how fresh that is, and which of the two other womps is failing. */
export function syncStatus(sync: SyncStatusProps): Html {
  const { feeds, unread } = sync.subscriptions;
  const { finishedAt } = sync.state;
  return html`${syncProblems(sync)}
    <p class="mb-2">
      ReaderWomp has ${countFeeds(feeds.length)} and ${count(unread, 'unread post')} for you.
    </p>
    <p class="text-small mb-5 text-(--muted)">
      ${
        finishedAt === undefined
          ? 'It has not had everything from RiverWomp yet.'
          : html`It last had everything from RiverWomp ${ago(finishedAt, sync.now)}.`
      }
    </p>`;
}

/** Which of the two other womps is failing, if one is. */
export function syncProblems({
  state: { opmlWomp, riverWomp },
  isListHidden,
  riverListError,
  now,
}: Omit<SyncStatusProps, 'subscriptions'>): Html {
  return html`${opmlWomp && opmlWompProblem(opmlWomp, now)}
  ${riverWomp && riverWompProblem(riverWomp, now)}
  ${listReadingProblem({ isListHidden, riverListError })}`;
}

function opmlWompProblem({ problem, since }: NonNullable<SyncState['opmlWomp']>, now: Date): Html {
  const why = listsProblemText(problem);
  if (problem !== 'no-such-list') {
    return failure({ womp: 'OpmlWomp', why, whatToDo: connectAgain(problem) }, ago(since, now));
  }
  return notice(html`${why} ${chooseAnother()} ${STILL_THERE.OpmlWomp}`);
}

const chooseAnother = () =>
  html`<a class="link" href="/settings">Unlink it in settings</a>, and choose another one.`;

/** Why a change to the list did not go through. */
export function notSaved(problem: ListsProblem): Html {
  const why = problem === 'unavailable' ? NO_ANSWER : listsProblemText(problem);
  return notice(
    html`<p class="font-semibold">This is not saved.</p>
      <p>
        ${why}
        ${problem === 'no-such-list' ? chooseAnother() : connectAgain(problem, '/subscriptions')}
      </p>`,
  );
}

/** A change that was made can show later, because only the answer to it was lost. */
const NO_ANSWER =
  'OpmlWomp did not give an answer. Try again in a moment, which does no harm. If OpmlWomp made the change after all, it shows here within a few minutes.';

function riverWompProblem(
  { problem, since }: NonNullable<SyncState['riverWomp']>,
  now: Date,
): Html {
  const why = riverProblemText(problem);
  if (problem === 'outdated') return notice(why);
  if (problem === 'no-such-river') return notice(html`${why} ${followAgain('Make it again')}`);
  return failure({ womp: 'RiverWomp', why, whatToDo: connectAgain(problem) }, ago(since, now));
}

/** RiverWomp answers, and gets nothing from OpmlWomp. */
function listReadingProblem({
  isListHidden,
  riverListError,
}: Pick<SyncStatusProps, 'isListHidden' | 'riverListError'>): Html | undefined {
  if (isListHidden) {
    return notice(
      html`Your list is private in OpmlWomp, and RiverWomp may not read it, so no new posts come.
      ${followAgain('Let RiverWomp read it')}`,
    );
  }
  if (riverListError === null) return undefined;
  return notice(
    html`RiverWomp cannot read your list now: ${riverListError} ${followAgain('Try again')}`,
  );
}

/** Setup's last step does everything that is missing, so it also repairs what broke later. */
function followAgain(label: string): Html {
  return html`<form class="mt-3" method="post" action="/setup/river">
    <button class="btn btn-sm btn-primary" type="submit">${label}</button>
  </form>`;
}

/** For a problem that connecting again can solve. */
function connectAgain(
  problem: ListsProblem | RiverProblem,
  returnTo: '/' | '/subscriptions' = '/',
): Html | undefined {
  if (problem !== 'disconnected' && problem !== 'not-allowed') return undefined;
  const path = `/auth/connect?return_to=${encodeURIComponent(returnTo)}`;
  return html`<a class="link" href="${path}">Connect again</a>`;
}

/** Why the list cannot be read now, unless the sync's status on the same page says it already. */
export function listProblem(
  problem: ListsProblem,
  sync: SyncStatusProps | undefined,
): Html | undefined {
  return sync?.state.opmlWomp === undefined ? notice(listsProblemText(problem)) : undefined;
}

const STILL_THERE = {
  OpmlWomp: 'You still have your feeds and folders as they were.',
  RiverWomp: 'You can still read the posts that came before. ReaderWomp keeps trying.',
};

interface Failure {
  womp: keyof typeof STILL_THERE;
  why: string;
  whatToDo: Html | undefined;
}

function failure({ womp, why, whatToDo }: Failure, when: string): Html {
  return notice(
    html`<p class="font-semibold">${womp} stopped working for ReaderWomp ${when}.</p>
      <p>${why} ${STILL_THERE[womp]} ${whatToDo}</p>`,
  );
}

function ago(then: Date, now: Date): string {
  const ms = now.getTime() - then.getTime();
  if (ms < MINUTE_MS) return 'just now';
  if (ms < HOUR_MS) return `${count(Math.floor(ms / MINUTE_MS), 'minute')} ago`;
  if (ms < DAY_MS) return `${count(Math.floor(ms / HOUR_MS), 'hour')} ago`;
  return `${count(Math.floor(ms / DAY_MS), 'day')} ago`;
}
