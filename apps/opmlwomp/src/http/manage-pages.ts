import { log } from '@wompland/telemetry';
import type { Context } from 'hono';

import type { List, ListContents } from '../db/lists.ts';
import { ListEditor } from '../list-editor.ts';
import { fetchListUses, type ListUsingWomp } from '../list-uses.ts';
import { wompsReading } from '../sharing.ts';
import type { Html } from '../ui/layout.ts';
import { listPage, type ListPageState } from '../ui/list-page.ts';
import type { ShownListUse } from '../ui/list-uses.ts';
import { ListProblems } from '../ui/problems.ts';
import type { AppDeps } from './app.ts';
import { serverOrigin } from './origin.ts';
import { pageCsp, setPageHeaders } from './page-headers.ts';

/** Answers with the pages where a person manages their lists. */
export class ManagePages {
  readonly #deps: AppDeps;
  readonly #editor: ListEditor;

  constructor(deps: AppDeps) {
    this.#deps = deps;
    this.#editor = new ListEditor(deps);
  }

  show(
    c: Context,
    body: Html,
    status: 200 | 400 | 404 | 409 | 413 | 500 = 200,
  ): Response | Promise<Response> {
    setPageHeaders(c, pageCsp(this.#deps.config.signIn?.issuer));
    return c.html(body, status);
  }

  /** Shows a list with what is in it, what is broken and where it is used. */
  async showList(
    c: Context,
    list: List,
    { status = 200, ...state }: ListPageState & { status?: 200 | 400 | 409 } = {},
  ): Promise<Response> {
    const { store, config } = this.#deps;
    const contents = store.lists.contentsOf(list);
    const [problems, uses] = await Promise.all([
      this.#problemsIn(list, contents),
      this.#usesOf(c, list),
    ]);
    const shown = {
      list,
      address: this.addressOf(c, list),
      contents,
      problems,
      uses,
      womps: this.#isAlone() ? [] : config.sharingWomps,
      readers: wompsReading(list, this.#deps),
    };
    return this.show(c, listPage(shown, state), status);
  }

  /** The whole address where the list is published. */
  addressOf(c: Context, list: List): string {
    return serverOrigin(c, this.#deps.config) + this.#editor.pathOf(list);
  }

  /** With a sign-in server that knows no womps, this one works as if it were alone. */
  #isAlone(): boolean {
    return this.#deps.signIn?.connectsWomps === false;
  }

  /** Asking about the feeds of a list tells RiverWomp what is in it. */
  #riverWompMayRead(list: List): boolean {
    if (this.#isAlone()) return false;
    const { riverWompOrigin } = this.#deps.config;
    return (
      !list.isPrivate || wompsReading(list, this.#deps).some(({ url }) => url === riverWompOrigin)
    );
  }

  /** The page works without them, so a failure to learn them is only logged. */
  async #problemsIn(
    list: List,
    { subscriptions, folders, includes }: ListContents,
  ): Promise<ListProblems> {
    const { findProblems } = this.#deps;
    const feeds = [...subscriptions, ...folders.flatMap((folder) => folder.subscriptions)];
    const urls = [...feeds.map(({ feedUrl }) => feedUrl), ...includes.map(({ url }) => url)];
    if (findProblems === undefined || urls.length === 0 || !this.#riverWompMayRead(list)) {
      return new ListProblems([]);
    }
    try {
      return new ListProblems(await findProblems(urls));
    } catch (error) {
      log.error('Could not ask RiverWomp which feeds are broken', error);
      return new ListProblems([]);
    }
  }

  /** Where the person uses the list in other womps. The page works without the ones that do not say. */
  async #usesOf(c: Context, list: List): Promise<ShownListUse[]> {
    const { config, signIn } = this.#deps;
    const grant = await signIn?.signInGrant(c);
    if (signIn === undefined || grant === undefined) return [];
    const usesIn = async ({ name, url, scope }: ListUsingWomp): Promise<ShownListUse[]> => {
      try {
        const fetchFromWomp = signIn.destination(url).forPerson(grant, scope);
        const uses = await fetchListUses(fetchFromWomp, config.userAgent);
        return uses
          .filter(({ list: used }) =>
            'id' in used
              ? used.id === list.id
              : this.#editor.isAt(list, used.url, serverOrigin(c, config)),
          )
          .map((use) => ({ ...use, womp: name }));
      } catch (error) {
        log.error(`Could not ask ${name} whether it uses a list`, error);
        return [];
      }
    };
    return (await Promise.all(config.listUsingWomps.map(usesIn))).flat();
  }
}
