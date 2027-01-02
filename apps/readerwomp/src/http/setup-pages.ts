import { notice } from '@wompland/pages';
import { html } from 'hono/html';

import type { Connection } from '../setup.ts';
import { listsProblemText } from '../ui/notices.ts';
import {
  chooseListPage,
  connectProblemPage,
  followListPage,
  listsUnavailablePage,
  type ChooseListProps,
} from '../ui/setup.ts';
import type { AppDeps } from './app.ts';
import { connectionNotice } from './connection-notice.ts';
import type { FollowProblem } from './follow-problem.ts';
import { isDisconnected, linkedList } from './linked-list.ts';
import { listsProblemOf } from './lists-problem-of.ts';
import { pageSender, personOf, type PageStatus, type PersonContext } from './person-context.ts';

const NEW_LIST_TITLE = 'My feeds';

/** Answers with the steps of setting ReaderWomp up, and with what went wrong at one. */
export class SetupPages {
  readonly #deps: AppDeps;
  readonly #issuer: string;
  readonly #page: ReturnType<typeof pageSender>;

  constructor(deps: AppDeps) {
    this.#deps = deps;
    this.#issuer = deps.config.signIn.issuer;
    this.#page = pageSender(this.#issuer);
  }

  /**
   * Gets a new connection in place of one that has ended, and comes back to choosing a list with
   * the title that was typed. When that did not work, the page says why.
   */
  async reconnect(c: PersonContext, connection: Connection, title?: string): Promise<Response> {
    const typed = title === undefined ? '' : `?${new URLSearchParams({ title }).toString()}`;
    const connecting = await this.#deps.signIn.connectSilently(c, `/setup${typed}`);
    if (connecting) return connecting;
    const ended = notice(listsProblemText('disconnected'));
    return this.#page(
      c,
      connectProblemPage(html`${ended} ${connectionNotice(c, connection, this.#issuer)}`),
    );
  }

  async showLists(
    c: PersonContext,
    connection: Connection,
    { status = 200, ...props }: Partial<ChooseListProps> & { status?: PageStatus } = {},
  ): Promise<Response> {
    try {
      const lists = await this.#deps.opmlLists.all(connection);
      const partly = connectionNotice(c, connection, this.#issuer);
      const shown = { lists, notice: partly, title: NEW_LIST_TITLE, ...props };
      return this.#page(c, chooseListPage(shown), status);
    } catch (error) {
      const problem = listsProblemOf(error);
      if (problem === 'disconnected') return this.reconnect(c, connection, props.title);
      const text = notice(listsProblemText(problem));
      if (problem === 'unavailable') return this.#page(c, listsUnavailablePage(text), 503);
      return this.#page(c, connectProblemPage(text));
    }
  }

  /** The last step as a page, with why it did not work if it was just tried. */
  async showFollowing(c: PersonContext, problem?: FollowProblem): Promise<Response> {
    const { store, opmlLists } = this.#deps;
    const setup = store.setups.of(personOf(c));
    // After a failure nobody should wait for another answer of OpmlWomp.
    const list = problem === undefined ? await linkedList(opmlLists, setup) : undefined;
    const hasEnded = problem?.hasEnded || isDisconnected(list);
    const connecting = hasEnded && (await this.#deps.signIn.connectSilently(c, '/setup'));
    if (connecting) return connecting;
    const missing = connectionNotice(c, setup.connection, this.#issuer);
    const ended = problem === undefined && hasEnded && notice(listsProblemText('disconnected'));
    const props = {
      list,
      // The missing permissions say the same as a refusal, and name them.
      notice: html`${problem?.isRefusal && missing ? '' : problem?.notice} ${ended} ${missing}`,
      isFollowed: setup.river !== undefined,
      needsConnecting: hasEnded || problem?.isRefusal || missing !== undefined,
    };
    return this.#page(c, followListPage(props), problem === undefined ? 200 : 503);
  }
}
