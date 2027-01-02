import type { OidcEnv } from '@wompland/oidc-client';
import { notice } from '@wompland/pages';
import { Hono } from 'hono';

import { isComplete, nextStep, type Connection } from '../setup.ts';
import { listsProblemText, listUnreadNotice } from '../ui/notices.ts';
import { connectPage, connectProblemPage } from '../ui/setup.ts';
import type { AppDeps } from './app.ts';
import { connectionNotice } from './connection-notice.ts';
import { followProblemOf } from './follow-problem.ts';
import { formText } from './form-text.ts';
import { listsProblemOf } from './lists-problem-of.ts';
import { pageSender, personOf, type PersonContext } from './person-context.ts';
import { SetupPages } from './setup-pages.ts';
import { syncForAWhile } from './sync-for-a-while.ts';
import { unlinkList, unlinkNotice } from './unlink-list.ts';

/** Usually enough to have the feeds, so that the reader does not open without them. */
const FIRST_SYNC_WAIT_MS = 3_000;

/** Connects a person to OpmlWomp and RiverWomp, and links the list that they read. */
export function setupRoutes(deps: AppDeps): Hono<OidcEnv> {
  const { store, config, signIn, opmlLists, following } = deps;
  const { setups } = store;
  const { issuer } = config.signIn;
  const { riverWompUrl } = config;
  const page = pageSender(issuer);
  const pages = new SetupPages(deps);
  const setupOf = (c: PersonContext) => setups.of(personOf(c));
  const follow = (c: PersonContext) => followList(c, deps, pages);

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

  const routes = new Hono<OidcEnv>();

  routes.get('/', async (c) => {
    const setup = setupOf(c);
    const { connection } = setup;
    const step = nextStep(setup);
    if (step === undefined) return c.redirect('/');
    const connecting = !isComplete(connection) && (await signIn.connectSilently(c));
    if (connecting) return connecting;
    if (step === 'connect' || connection === undefined) {
      const problem = connectionNotice(c, connection, issuer);
      return page(c, problem === undefined ? connectPage() : connectProblemPage(problem));
    }
    if (step === 'follow-list') return pages.showFollowing(c);
    const left = unlinkNotice(c, riverWompUrl);
    const title = c.req.query('title');
    return pages.showLists(c, connection, {
      ...(left === undefined ? {} : { notice: left }),
      ...(title === undefined ? {} : { title }),
    });
  });

  routes.post('/river', follow);
  routes.post('/unlink', (c) => unlinkList(c, following, '/setup'));

  routes.post(
    '/list',
    choosingList(async (c, connection) => {
      const listId = await formText(c, 'list');
      try {
        const { id } = await opmlLists.get(connection, listId);
        setups.linkList(personOf(c), id);
      } catch (error) {
        const problem = listsProblemOf(error);
        if (problem === 'disconnected') return pages.reconnect(c, connection);
        const status = problem === 'no-such-list' ? 404 : 503;
        return pages.showLists(c, connection, {
          status,
          notice: notice(listsProblemText(problem)),
        });
      }
      return follow(c);
    }),
  );

  routes.post(
    '/new-list',
    choosingList(async (c, connection) => {
      const title = await formText(c, 'title');
      try {
        const { id } = await opmlLists.create(connection, title);
        setups.linkList(personOf(c), id);
      } catch (error) {
        const problem = listsProblemOf(error);
        if (problem === 'disconnected') return pages.reconnect(c, connection, title);
        const text = listsProblemText(problem);
        if (problem === 'title-taken' || problem === 'title-refused') {
          const status = problem === 'title-taken' ? 409 : 400;
          return pages.showLists(c, connection, { status, title, titleError: text });
        }
        return pages.showLists(c, connection, { status: 503, title, notice: notice(text) });
      }
      return follow(c);
    }),
  );

  return routes;
}

/** Has RiverWomp follow the linked list, and leads to its first posts. */
async function followList(
  c: PersonContext,
  { following, syncs, config }: AppDeps,
  pages: SetupPages,
): Promise<Response> {
  const person = personOf(c);
  try {
    const listError = await following.start(person);
    if (listError !== undefined) {
      const unread = listUnreadNotice(listError, config.signIn.issuer);
      return pages.showFollowing(c, { notice: unread, hasEnded: false, isRefusal: false });
    }
  } catch (error) {
    return pages.showFollowing(c, followProblemOf(error));
  }
  await syncForAWhile(syncs, person, FIRST_SYNC_WAIT_MS);
  return c.redirect('/', 303);
}
