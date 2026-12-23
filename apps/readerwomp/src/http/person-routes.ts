import { connectProblemOf, type OidcEnv } from '@wompland/oidc-client';
import { log, untraced } from '@wompland/telemetry';
import { Hono, type Context } from 'hono';
import { setTimeout as delay } from 'node:timers/promises';
import { bodyLimit } from 'hono/body-limit';
import { csrf } from 'hono/csrf';

import { ListsError, type ListsProblem } from '../opml-lists.ts';
import { CONNECTION_SCOPES, missingFrom } from '../permissions.ts';
import { personId } from '../person.ts';
import { nextStep, type Connection, type Setup } from '../setup.ts';
import { subscriptionsOf } from '../subscriptions.ts';
import type { Html } from '../ui/layout.ts';
import { connectProblemNotice, listsProblemText, notAllowedNotice, notice } from '../ui/notices.ts';
import { readerPage } from '../ui/reader.ts';
import { settingsPage, type ListState } from '../ui/settings.ts';
import {
  chooseListPage,
  connectPage,
  listsUnavailablePage,
  type ChooseListProps,
} from '../ui/setup.ts';
import type { SyncStatusProps } from '../ui/sync-status.ts';
import type { AppDeps } from './app.ts';
import { pageCsp, setPageHeaders } from './page-headers.ts';

const MAX_BODY_BYTES = 16 * 1024;
/** A first sync takes longer than anyone waits. It goes on after the answer. */
const REFRESH_WAIT_MS = 8_000;
const NEW_LIST_TITLE = 'My feeds';

type PersonContext = Context<OidcEnv>;
type Status = 200 | 400 | 404 | 409 | 503;

/** What a signed-in person sees: setup, where they land after it, and settings. */
export function personRoutes({ store, config, opmlLists, syncs }: AppDeps): Hono<OidcEnv> {
  const { setups } = store;
  const { issuer, appUrl } = config.signIn;
  const { opmlWompUrl } = config;

  const page = (c: Context, body: Html, status: Status = 200) => {
    setPageHeaders(c, pageCsp(issuer));
    return c.html(body, status);
  };
  const personOf = (c: PersonContext) => personId(c.var.user.sub);
  const setupOf = (c: PersonContext) => setups.of(personOf(c));

  /** What stands in the way of a connection that can do everything, if anything does. */
  const connectionNotice = (
    c: PersonContext,
    connection: Connection | undefined,
  ): Html | undefined => {
    const problem = connectProblemOf(c);
    if (problem !== undefined && problem !== 'not-allowed') return connectProblemNotice(problem);
    const allowed = problem === 'not-allowed' ? [] : (connection?.scopes ?? CONNECTION_SCOPES);
    const missing = missingFrom(allowed);
    return missing.length === 0 ? undefined : notAllowedNotice(missing, issuer);
  };

  const showLists = async (
    c: PersonContext,
    connection: Connection,
    { status = 200, ...props }: Partial<ChooseListProps> & { status?: Status } = {},
  ): Promise<Response> => {
    try {
      const lists = await opmlLists.all(connection);
      const partly = connectionNotice(c, connection);
      const shown = { lists, notice: partly, title: NEW_LIST_TITLE, ...props };
      return page(c, chooseListPage(shown), status);
    } catch (error) {
      const problem = problemOf(error);
      const text = notice(listsProblemText(problem));
      return problem === 'unavailable'
        ? page(c, listsUnavailablePage(text), 503)
        : page(c, connectPage(text));
    }
  };

  const linkedList = async ({ connection, listId }: Setup): Promise<ListState | undefined> => {
    if (listId === undefined) return undefined;
    if (connection === undefined) return { problem: 'disconnected' };
    try {
      return await opmlLists.get(connection, listId);
    } catch (error) {
      return { problem: problemOf(error) };
    }
  };

  const syncStatusOf = (c: PersonContext, { riverId }: Setup): SyncStatusProps | undefined => {
    if (riverId === undefined) return undefined;
    const person = personOf(c);
    return {
      state: store.syncs.state(person),
      subscriptions: subscriptionsOf(store, person),
      riverListError: store.syncs.river(person)?.error ?? null,
      now: new Date(),
    };
  };

  /** Runs the list step for someone who is at it. Anyone else is sent on to where they are. */
  const choosingList =
    (choose: (c: PersonContext, connection: Connection) => Promise<Response>) =>
    async (c: PersonContext): Promise<Response> => {
      const setup = setupOf(c);
      const { connection } = setup;
      if (connection === undefined || nextStep(setup) !== 'choose-list')
        return c.redirect('/', 303);
      return choose(c, connection);
    };

  const routes = new Hono<OidcEnv>();
  routes.use(csrf({ origin: new URL(appUrl).origin }), bodyLimit({ maxSize: MAX_BODY_BYTES }));

  routes.get('/', async (c) => {
    const setup = setupOf(c);
    if (nextStep(setup) !== undefined) return c.redirect('/setup');
    const list = await linkedList(setup);
    if (list === undefined) return c.redirect('/setup');
    return page(c, readerPage({ list, sync: syncStatusOf(c, setup), opmlWompUrl }));
  });

  routes.post('/refresh', async (c) => {
    const sync = untraced(() => syncs.sync(personOf(c)));
    await Promise.race([sync, delay(REFRESH_WAIT_MS, undefined, { ref: false })]);
    return c.redirect('/', 303);
  });

  routes.get('/setup', (c) => {
    const setup = setupOf(c);
    const { connection } = setup;
    const step = nextStep(setup);
    if (step === undefined) return c.redirect('/');
    if (step === 'connect' || connection === undefined) {
      return page(c, connectPage(connectionNotice(c, connection)));
    }
    return showLists(c, connection);
  });

  routes.post(
    '/setup/list',
    choosingList(async (c, connection) => {
      const listId = await formText(c, 'list');
      try {
        const { id } = await opmlLists.get(connection, listId);
        setups.linkList(personOf(c), id);
        return c.redirect('/', 303);
      } catch (error) {
        const problem = problemOf(error);
        const status = problem === 'no-such-list' ? 404 : 503;
        return showLists(c, connection, { status, notice: notice(listsProblemText(problem)) });
      }
    }),
  );

  routes.post(
    '/setup/new-list',
    choosingList(async (c, connection) => {
      const title = await formText(c, 'title');
      try {
        const { id } = await opmlLists.create(connection, title);
        setups.linkList(personOf(c), id);
        return c.redirect('/', 303);
      } catch (error) {
        const problem = problemOf(error);
        const text = listsProblemText(problem);
        if (problem === 'title-taken' || problem === 'title-refused') {
          const status = problem === 'title-taken' ? 409 : 400;
          return showLists(c, connection, { status, title, titleError: text });
        }
        return showLists(c, connection, { status: 503, title, notice: notice(text) });
      }
    }),
  );

  routes.get('/settings', async (c) => {
    const setup = setupOf(c);
    const { connection } = setup;
    return page(
      c,
      settingsPage({
        list: await linkedList(setup),
        sync: syncStatusOf(c, setup),
        connection,
        notice: connectionNotice(c, connection),
        opmlWompUrl,
        issuer,
      }),
    );
  });

  routes.post('/settings/unlink', (c) => {
    setups.unlinkList(personOf(c));
    return c.redirect('/settings', 303);
  });

  return routes;
}

/** A field of the form that was sent, or nothing when the form lacks it. */
async function formText(c: Context, name: string): Promise<string> {
  const value = (await c.req.parseBody())[name];
  return typeof value === 'string' ? value : '';
}

/** Any other error is a fault of ReaderWomp's own. A failure of OpmlWomp is logged here, once. */
function problemOf(error: unknown): ListsProblem {
  if (!(error instanceof ListsError)) throw error;
  if (error.problem === 'unavailable') log.error('OpmlWomp could not be used', error);
  return error.problem;
}
