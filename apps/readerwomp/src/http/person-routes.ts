import { connectProblemOf, type OidcEnv } from '@wompland/oidc-client';
import { log } from '@wompland/telemetry';
import { Hono, type Context } from 'hono';
import { html } from 'hono/html';

import { hashesOf, newPassword } from '../app-passwords.ts';
import { GOOGLE_READER_PATH } from '../google-reader/routes.ts';
import { ListsError } from '../opml-lists.ts';
import { CONNECTION_SCOPES, missingFrom } from '../permissions.ts';
import { personId } from '../person.ts';
import { RiverError } from '../rivers.ts';
import { isComplete, nextStep, type Connection, type Setup } from '../setup.ts';
import { MAX_NAME_LENGTH, newPasswordPage, type AppSignIn } from '../ui/app-passwords.ts';
import { Calendar } from '../ui/calendar.ts';
import type { Html } from '../ui/layout.ts';
import {
  connectProblemNotice,
  listUnreadNotice,
  listsProblemText,
  notAllowedNotice,
  notice,
  riverLeftNotice,
  riverProblemText,
} from '../ui/notices.ts';
import { settingsPage, type ListState } from '../ui/settings.ts';
import {
  chooseListPage,
  connectPage,
  connectProblemPage,
  followListPage,
  listsUnavailablePage,
  type ChooseListProps,
} from '../ui/setup.ts';
import type { AppDeps } from './app.ts';
import { connectFailureOf } from './connect-failure-of.ts';
import { formText } from './form-text.ts';
import { listsProblemOf } from './lists-problem-of.ts';
import { pageCsp, setPageHeaders } from './page-headers.ts';
import { syncAfterConnecting } from './sync-after-connecting.ts';
import { syncForAWhile } from './sync-for-a-while.ts';
import { syncStatusOf } from './sync-status-of.ts';
import { timeZoneOf } from './time-zone.ts';

const NEW_LIST_TITLE = 'My feeds';
/** Usually enough to have the feeds, so that the reader does not open without them. */
const FIRST_SYNC_WAIT_MS = 3_000;

type PersonContext = Context<OidcEnv>;
type Status = 200 | 400 | 404 | 409 | 503;

/** What a signed-in person sees besides their posts: setup, where they land after it, and settings. */
export function personRoutes(deps: AppDeps): Hono<OidcEnv> {
  const { store, config, signIn, opmlLists, following, syncs, clock } = deps;
  const { setups, appPasswords } = store;
  const { issuer } = config.signIn;
  const { opmlWompUrl, riverWompUrl } = config;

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
    const failure = connectFailureOf(c);
    if (failure !== undefined) return connectProblemNotice(failure);
    const allowed =
      connectProblemOf(c) === 'not-allowed' ? [] : (connection?.scopes ?? CONNECTION_SCOPES);
    const missing = missingFrom(allowed);
    return missing.length === 0 ? undefined : notAllowedNotice(missing, issuer);
  };

  /**
   * Gets a new connection in place of one that has ended, and comes back to choosing a list with
   * the title that was typed. When that did not work, the page says why.
   */
  const reconnect = async (
    c: PersonContext,
    connection: Connection,
    title?: string,
  ): Promise<Response> => {
    const typed = title === undefined ? '' : `?${new URLSearchParams({ title }).toString()}`;
    const connecting = await signIn.connectSilently(c, `/setup${typed}`);
    if (connecting) return connecting;
    const ended = notice(listsProblemText('disconnected'));
    return page(c, connectProblemPage(html`${ended} ${connectionNotice(c, connection)}`));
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
      const problem = listsProblemOf(error);
      if (problem === 'disconnected') return reconnect(c, connection, props.title);
      const text = notice(listsProblemText(problem));
      if (problem === 'unavailable') return page(c, listsUnavailablePage(text), 503);
      return page(c, connectProblemPage(text));
    }
  };

  const linkedList = async ({ connection, listId }: Setup): Promise<ListState | undefined> => {
    if (listId === undefined) return undefined;
    if (connection === undefined) return { problem: 'disconnected' };
    try {
      return await opmlLists.get(connection, listId);
    } catch (error) {
      return { problem: listsProblemOf(error) };
    }
  };

  /** The last step as a page, with why it did not work if it was just tried. */
  const showFollowing = async (c: PersonContext, problem?: FollowProblem): Promise<Response> => {
    const setup = setupOf(c);
    // After a failure nobody should wait for another answer of OpmlWomp.
    const list = problem === undefined ? await linkedList(setup) : undefined;
    const hasEnded = problem?.hasEnded || isDisconnected(list);
    const connecting = hasEnded && (await signIn.connectSilently(c, '/setup'));
    if (connecting) return connecting;
    const missing = connectionNotice(c, setup.connection);
    const ended = problem === undefined && hasEnded && notice(listsProblemText('disconnected'));
    const props = {
      list,
      // The missing permissions say the same as a refusal, and name them.
      notice: html`${problem?.isRefusal && missing ? '' : problem?.notice} ${ended} ${missing}`,
      isFollowed: setup.river !== undefined,
      needsConnecting: hasEnded || problem?.isRefusal || missing !== undefined,
    };
    return page(c, followListPage(props), problem === undefined ? 200 : 503);
  };

  /** Has RiverWomp follow the linked list, and leads to its first posts. */
  const follow = async (c: PersonContext): Promise<Response> => {
    const person = personOf(c);
    try {
      const listError = await following.start(person);
      if (listError !== undefined) {
        const unread = listUnreadNotice(listError, issuer);
        return showFollowing(c, { notice: unread, hasEnded: false, isRefusal: false });
      }
    } catch (error) {
      return showFollowing(c, followProblemOf(error));
    }
    await syncForAWhile(syncs, person, FIRST_SYNC_WAIT_MS);
    return c.redirect('/', 303);
  };

  /** Links the list that `choose` gives, for someone at that step, and goes on with the next one. */
  const choosingList =
    (choose: (c: PersonContext, connection: Connection) => Promise<Response>) =>
    async (c: PersonContext): Promise<Response> => {
      const setup = setupOf(c);
      const { connection } = setup;
      // The form was sent twice, and the first one may still be waiting for RiverWomp.
      if (nextStep(setup) === 'follow-list') return follow(c);
      if (connection === undefined || nextStep(setup) !== 'choose-list')
        return c.redirect('/', 303);
      return choose(c, connection);
    };

  const unlink = async (c: PersonContext, returnTo: '/setup' | '/settings'): Promise<Response> => {
    const outcome = await following.end(personOf(c));
    return c.redirect(outcome === 'river-left' ? `${returnTo}?unlinked=river-left` : returnTo, 303);
  };
  const unlinkNotice = (c: PersonContext): Html | undefined =>
    c.req.query('unlinked') === 'river-left' ? riverLeftNotice(riverWompUrl) : undefined;

  const routes = new Hono<OidcEnv>();

  /** The reader answers this for everyone who has set ReaderWomp up. */
  routes.get('/', (c) => c.redirect('/setup'));

  routes.get('/setup', async (c) => {
    const setup = setupOf(c);
    const { connection } = setup;
    const step = nextStep(setup);
    if (step === undefined) return c.redirect('/');
    const connecting = !isComplete(connection) && (await signIn.connectSilently(c));
    if (connecting) return connecting;
    if (step === 'connect' || connection === undefined) {
      const problem = connectionNotice(c, connection);
      return page(c, problem === undefined ? connectPage() : connectProblemPage(problem));
    }
    if (step === 'follow-list') return showFollowing(c);
    const left = unlinkNotice(c);
    const title = c.req.query('title');
    return showLists(c, connection, {
      ...(left === undefined ? {} : { notice: left }),
      ...(title === undefined ? {} : { title }),
    });
  });

  routes.post('/setup/river', follow);
  routes.post('/setup/unlink', (c) => unlink(c, '/setup'));

  routes.post(
    '/setup/list',
    choosingList(async (c, connection) => {
      const listId = await formText(c, 'list');
      try {
        const { id } = await opmlLists.get(connection, listId);
        setups.linkList(personOf(c), id);
      } catch (error) {
        const problem = listsProblemOf(error);
        if (problem === 'disconnected') return reconnect(c, connection);
        const status = problem === 'no-such-list' ? 404 : 503;
        return showLists(c, connection, { status, notice: notice(listsProblemText(problem)) });
      }
      return follow(c);
    }),
  );

  routes.post(
    '/setup/new-list',
    choosingList(async (c, connection) => {
      const title = await formText(c, 'title');
      try {
        const { id } = await opmlLists.create(connection, title);
        setups.linkList(personOf(c), id);
      } catch (error) {
        const problem = listsProblemOf(error);
        if (problem === 'disconnected') return reconnect(c, connection, title);
        const text = listsProblemText(problem);
        if (problem === 'title-taken' || problem === 'title-refused') {
          const status = problem === 'title-taken' ? 409 : 400;
          return showLists(c, connection, { status, title, titleError: text });
        }
        return showLists(c, connection, { status: 503, title, notice: notice(text) });
      }
      return follow(c);
    }),
  );

  const appSignIn = (c: PersonContext): AppSignIn => ({
    serverUrl: new URL(GOOGLE_READER_PATH, config.signIn.appUrl).href,
    // Any name works, because the password says whose it is. Apps ask for one.
    username: c.var.user.username ?? 'reader',
  });

  const showSettings = async (c: PersonContext, { needsName = false } = {}) => {
    const setup = setupOf(c);
    const { connection } = setup;
    const list = await linkedList(setup);
    const canConnect = !needsName && (!isComplete(connection) || isDisconnected(list));
    const connecting = canConnect && (await signIn.connectSilently(c));
    if (connecting) return connecting;
    await syncAfterConnecting(store, syncs, personOf(c));
    return page(
      c,
      settingsPage({
        list,
        river: setup.river,
        sync: setup.river && syncStatusOf(store, personOf(c), config),
        connection,
        apps: {
          ...appSignIn(c),
          passwords: appPasswords.of(personOf(c)),
          calendar: new Calendar(timeZoneOf(c), clock()),
          needsName,
        },
        notice: html`${unlinkNotice(c)} ${connectionNotice(c, connection)}`,
        opmlWompUrl,
        riverWompUrl,
        issuer,
      }),
      needsName ? 400 : 200,
    );
  };
  routes.get('/settings', (c) => showSettings(c));

  routes.post('/settings/app-passwords', async (c) => {
    const name = (await formText(c, 'name')).trim();
    if (name === '' || name.length > MAX_NAME_LENGTH) return showSettings(c, { needsName: true });
    const password = newPassword();
    appPasswords.add(personOf(c), name, hashesOf(password), clock());
    const answer = page(c, newPasswordPage({ name, password }, appSignIn(c)));
    // Not even the browser keeps it, so going back later does not show it.
    c.header('Cache-Control', 'no-store');
    return answer;
  });

  routes.post('/settings/app-passwords/:id{[0-9]+}/revoke', (c) => {
    appPasswords.revoke(personOf(c), Number(c.req.param('id')));
    return c.redirect('/settings#apps', 303);
  });

  routes.post('/settings/unlink', (c) => unlink(c, '/settings'));

  return routes;
}

/** Whether the list could not be read because the connection has ended. */
function isDisconnected(list: ListState | undefined): boolean {
  return list !== undefined && 'problem' in list && list.problem === 'disconnected';
}

interface FollowProblem {
  notice: Html;
  /** Whether the connection has ended. */
  hasEnded: boolean;
  /** Whether AuthWomp does not allow it. */
  isRefusal: boolean;
}

/** Why a list could not be followed. Any other error is a fault of ReaderWomp's own. */
function followProblemOf(error: unknown): FollowProblem {
  if (!(error instanceof RiverError || error instanceof ListsError)) throw error;
  log.error('A list could not be followed', error);
  const text =
    error instanceof RiverError ? riverProblemText(error.problem) : listsProblemText(error.problem);
  return {
    notice: notice(text),
    hasEnded: error.problem === 'disconnected',
    isRefusal: error.problem === 'not-allowed',
  };
}
