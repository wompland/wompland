import { connectProblemOf, type OidcEnv } from '@wompland/oidc-client';
import { log } from '@wompland/telemetry';
import { Hono, type Context } from 'hono';
import { html } from 'hono/html';

import { hashesOf, newPassword } from '../app-passwords.ts';
import { GOOGLE_READER_PATH } from '../google-reader/routes.ts';
import { ListsError, type ListsProblem } from '../opml-lists.ts';
import { CONNECTION_SCOPES, missingFrom } from '../permissions.ts';
import { personId } from '../person.ts';
import { RiverError } from '../rivers.ts';
import { nextStep, type Connection, type Setup } from '../setup.ts';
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
  followListPage,
  listsUnavailablePage,
  type ChooseListProps,
} from '../ui/setup.ts';
import type { AppDeps } from './app.ts';
import { pageCsp, setPageHeaders } from './page-headers.ts';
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
  const { store, config, opmlLists, following, syncs, clock } = deps;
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

  /** The last step as a page, with why it did not work if it was just tried. */
  const showFollowing = async (c: PersonContext, problem?: FollowProblem): Promise<Response> => {
    const setup = setupOf(c);
    const missing = connectionNotice(c, setup.connection);
    const props = {
      // After a failure nobody should wait for another answer of OpmlWomp.
      list: problem === undefined ? await linkedList(setup) : undefined,
      // The missing permissions say the same as a refusal, and name them.
      notice: html`${problem?.isRefusal && missing ? '' : problem?.notice} ${missing}`,
      isFollowed: setup.river !== undefined,
      needsConnecting: problem?.needsConnecting || missing !== undefined,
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
        return showFollowing(c, { notice: unread, needsConnecting: false, isRefusal: false });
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

  routes.get('/setup', (c) => {
    const setup = setupOf(c);
    const { connection } = setup;
    const step = nextStep(setup);
    if (step === undefined) return c.redirect('/');
    if (step === 'connect' || connection === undefined) {
      return page(c, connectPage(connectionNotice(c, connection)));
    }
    if (step === 'follow-list') return showFollowing(c);
    const left = unlinkNotice(c);
    return showLists(c, connection, left && { notice: left });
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
        const problem = problemOf(error);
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
        const problem = problemOf(error);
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
    return page(
      c,
      settingsPage({
        list: await linkedList(setup),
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

/** A field of the form that was sent, or nothing when the form lacks it. */
async function formText(c: Context, name: string): Promise<string> {
  const value = (await c.req.parseBody())[name];
  return typeof value === 'string' ? value : '';
}

interface FollowProblem {
  notice: Html;
  needsConnecting: boolean;
  /** Whether AuthWomp does not allow it. */
  isRefusal: boolean;
}

/** Why a list could not be followed. Any other error is a fault of ReaderWomp's own. */
function followProblemOf(error: unknown): FollowProblem {
  if (!(error instanceof RiverError || error instanceof ListsError)) throw error;
  log.error('A list could not be followed', error);
  const text =
    error instanceof RiverError ? riverProblemText(error.problem) : listsProblemText(error.problem);
  const isRefusal = error.problem === 'not-allowed';
  const needsConnecting = isRefusal || error.problem === 'disconnected';
  return { notice: notice(text), needsConnecting, isRefusal };
}

/** Any other error is a fault of ReaderWomp's own. A failure of OpmlWomp is logged here, once. */
function problemOf(error: unknown): ListsProblem {
  if (!(error instanceof ListsError)) throw error;
  if (error.problem === 'unavailable') log.error('OpmlWomp could not be used', error);
  return error.problem;
}
