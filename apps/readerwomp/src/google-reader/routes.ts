import { log, untraced } from '@wompland/telemetry';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

import type { AccessProblem, AppAccess } from '../app-access.ts';
import type { Store } from '../db/store.ts';
import type { SignInLimit } from '../http/sign-in-limit.ts';
import { UnreadChangeError, type ListEditing } from '../list-editing.ts';
import { feedsInOpml, NotOpmlError } from '../opml-import.ts';
import { EditRefusedError, ListsError } from '../opml-lists.ts';
import type { PersonId } from '../person.ts';
import type { Clock } from '../time.ts';
import { listsProblemText } from '../ui/notices.ts';
import { itemContents, itemRefs, subscriptionList, tagList } from './answers.ts';
import { feedId, feedNumberOf, folderTitleOf, postIdOf, scopeOf, STATE } from './ids.ts';

/** Where apps such as NetNewsWire find ReaderWomp. FreshRSS has the same path, so people know it. */
export const GOOGLE_READER_PATH = '/api/greader.php';

export interface GoogleReaderDeps {
  store: Store;
  access: AppAccess;
  editing: ListEditing;
  signInLimit: SignInLimit;
  addressOf: (c: Context) => string;
  clock: Clock;
}

interface AppEnv {
  Variables: { person: PersonId };
}

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_OPML_BYTES = 8 * 1024 * 1024;
/** NetNewsWire gives up after 60 seconds. */
const IMPORT_WAIT_MS = 50_000;
const MOST_IDS_PER_PAGE = 10_000;
const USUAL_IDS_PER_PAGE = 20;
/** All of them are in memory at once, and 1,000 long ones took more than 256 MB. NetNewsWire asks for 150. */
const MOST_CONTENTS = 250;

/**
 * Google Reader has every change carry this. It protects a browser that sends cookies, and here
 * only the `Authorization` header lets anyone in, so it is the same for everyone and not checked.
 */
const EDIT_TOKEN = 'not-needed';

const wholeNumber = z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const idsQuery = z.object({
  s: z.string(),
  xt: z.string().optional(),
  ot: wholeNumber.max(8.64e12).optional(),
  n: wholeNumber.min(1).default(USUAL_IDS_PER_PAGE),
  c: wholeNumber.optional(),
});

/**
 * The part of the Google Reader API that NetNewsWire uses, in the way of FreshRSS. #120 on GitHub
 * says what the app sends, and which answers break it.
 */
export function googleReaderRoutes(deps: GoogleReaderDeps): Hono<AppEnv> {
  const { store, access, editing, signInLimit, addressOf, clock } = deps;
  const { posts } = store;

  const signedInApp: MiddlewareHandler<AppEnv> = async (c, next) => {
    const token = /^GoogleLogin auth=([\w-]+)$/.exec(c.req.header('authorization') ?? '')?.[1];
    const answer = token === undefined ? { problem: 'unknown' as const } : access.personWith(token);
    if ('problem' in answer) {
      // To a 401 an app signs in again, which says what is wrong. It must fail too, or that is a loop.
      const status = answer.problem === 'not-ready' ? 503 : 401;
      return c.text(PROBLEM_TEXT[answer.problem], status);
    }
    c.set('person', answer.person);
    await next();
  };

  const routes = new Hono<AppEnv>();
  routes.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof z.ZodError) return c.text('ReaderWomp does not understand this.', 400);
    if (error instanceof NotOpmlError) return c.text(error.message, 400);
    // Not 401 or 403, which an app shows as a wrong password.
    if (error instanceof EditRefusedError) return c.text(error.message, 409);
    if (error instanceof UnreadChangeError) return c.text(UNREAD_CHANGE, 503);
    if (error instanceof ListsError) {
      log.error('An app could not change a list', error);
      const text = listsProblemText(error.problem);
      if (error.problem === 'disconnected') return c.text(`${text} ${OPEN_IN_BROWSER}`, 409);
      return c.text(text, error.problem === 'unavailable' ? 503 : 409);
    }
    log.error(`${c.req.method} ${c.req.path} failed`, error);
    return c.text('Internal server error.', 500);
  });
  routes.use(async (c, next) => {
    await next();
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Content-Type-Options', 'nosniff');
  });

  routes.post('/accounts/ClientLogin', bodyLimit({ maxSize: MAX_BODY_BYTES }), async (c) => {
    const address = addressOf(c);
    const wait = signInLimit.secondsToWait(address);
    if (wait !== undefined) {
      c.header('Retry-After', String(wait));
      return c.text('Error=BadAuthentication\nToo many wrong passwords. Try again later.\n', 429);
    }
    // `Email` is not looked at. A password belongs to one person, and a username can change.
    const password = (await formOf(c)).get('Passwd') ?? '';
    const answer = await access.signIn(password);
    if ('token' in answer) {
      const { token } = answer;
      return c.text(`SID=${token}\nLSID=null\nAuth=${token}\n`);
    }
    if (answer.problem === 'unknown') signInLimit.noteWrong(address, password);
    const { status, code } = SIGN_IN_REFUSALS[answer.problem];
    return c.text(`Error=${code}\n${PROBLEM_TEXT[answer.problem]}\n`, status);
  });

  const api = new Hono<AppEnv>();
  api.use(signedInApp);
  // This one before the general limit, because an OPML file can be long.
  api.post('/subscription/import', bodyLimit({ maxSize: MAX_OPML_BYTES }), async (c) => {
    const { person } = c.var;
    const feeds = feedsInOpml(await c.req.text());
    const importing = untraced(() => editing.importFeeds(person, feeds));
    const refused = await Promise.race([
      importing,
      delay(IMPORT_WAIT_MS, 'later' as const, { ref: false }),
    ]);
    if (refused === 'later') {
      importing.catch((error: unknown) => log.error('An import did not finish', error));
    } else if (refused > 0) {
      log.warn(`OpmlWomp could not add ${refused} of ${feeds.length} feeds of an import`);
      if (refused === feeds.length) return c.text('None of the feeds could be added.', 422);
    }
    return c.text('OK');
  });
  api.use(bodyLimit({ maxSize: MAX_BODY_BYTES }));

  api.get('/token', (c) => c.text(EDIT_TOKEN));
  api.get('/tag/list', (c) => c.json(tagList(posts.followedFeeds(c.var.person))));
  api.get('/subscription/list', (c) => c.json(subscriptionList(posts.followedFeeds(c.var.person))));

  api.get('/stream/items/ids', (c) => {
    const { s, xt, ot, n, c: before } = idsQuery.parse(c.req.query());
    const isStarred = s === STATE.starred;
    const scope = isStarred ? { kind: 'everything' as const } : scopeOf(s);
    if (scope === undefined) return c.text('ReaderWomp has no such stream.', 400);
    const unreadOrAll = xt === STATE.read ? 'unread' : 'all';
    const limit = Math.min(n, MOST_IDS_PER_PAGE);
    // An app sends this back as `ot`, so it is from before the posts were looked up.
    c.header('Date', clock().toUTCString());
    const ids = posts.ids(c.var.person, {
      view: isStarred ? 'starred' : unreadOrAll,
      scope,
      receivedSince: ot === undefined ? undefined : new Date(ot * 1000),
      before,
      limit: limit + 1,
    });
    const page = ids.slice(0, limit);
    return c.json(itemRefs(page, ids.length > limit ? page.at(-1) : undefined));
  });

  api.post('/stream/items/contents', async (c) => {
    const { person } = c.var;
    const wanted = postIdsIn(await formOf(c));
    if (wanted.length > MOST_CONTENTS) return c.text(`Ask for ${MOST_CONTENTS} at most.`, 400);
    const titles = new Map(posts.followedFeeds(person).map(({ id, title }) => [id, title]));
    const titleOfFeed = (id: number) => titles.get(id) ?? posts.feed(person, id)?.title ?? '';
    return c.json(itemContents(posts.byIds(person, wanted), { titleOfFeed, now: clock() }));
  });

  /** Passes over posts that are not there. An app sends a refused change again for ever. */
  api.post('/edit-tag', async (c) => {
    const { person } = c.var;
    const form = await formOf(c);
    const ids = postIdsIn(form);
    const now = clock();
    store.transaction(() => {
      for (const [name, isOn] of [
        ['r', false],
        ['a', true],
      ] as const) {
        const states = form.getAll(name);
        if (states.includes(STATE.read)) posts.setRead(person, ids, isOn, now);
        if (states.includes(STATE.starred)) posts.setStarred(person, ids, isOn, now);
      }
    });
    return c.text('OK');
  });

  api.post('/subscription/quickadd', async (c) => {
    const query = (await formOf(c)).get('quickadd')?.replace(/^feed\//, '') ?? '';
    try {
      const added = await editing.add(c.var.person, query);
      if (added.kind !== 'feed')
        return c.json({ numResults: 0, query, error: NO_FEED[added.kind] });
      return c.json({ numResults: 1, query, streamId: feedId(added.id) });
    } catch (error) {
      if (!(error instanceof EditRefusedError)) throw error;
      return c.json({ numResults: 0, query, error: error.message });
    }
  });

  api.post('/subscription/edit', async (c) => {
    const { person } = c.var;
    const form = await formOf(c);
    const feed = feedNumberOf(form.get('s') ?? '');
    if (feed === undefined) return c.text('ReaderWomp has no such feed.', 404);
    const action = form.get('ac');
    if (action === 'unsubscribe') await editing.removeFeed(person, feed);
    else if (action === 'edit') await editFeed(person, feed, form);
    else return c.text('ReaderWomp does not know this action.', 400);
    return c.text('OK');
  });

  /** A list has a feed in one folder of its own, so adding it to a folder takes it out of the other. */
  const editFeed = async (person: PersonId, feed: number, form: URLSearchParams) => {
    const title = form.get('t') || undefined;
    const to = folderTitleOf(form.get('a') ?? '');
    const from = folderTitleOf(form.get('r') ?? '');
    if (title !== undefined || to !== undefined) {
      await editing.changeFeed(person, feed, {
        ...(title !== undefined && { title }),
        ...(to !== undefined && { folder: to }),
      });
    }
    if (to === undefined && from !== undefined) await editing.takeOutOfFolder(person, feed, from);
  };

  api.post('/rename-tag', async (c) => {
    const form = await formOf(c);
    const title = folderTitleOf(form.get('s') ?? '');
    const newTitle = folderTitleOf(form.get('dest') ?? '');
    if (title === undefined || newTitle === undefined) return c.text('Name two folders.', 400);
    await editing.renameFolder(c.var.person, title, newTitle);
    return c.text('OK');
  });

  api.post('/disable-tag', async (c) => {
    const body = await c.req.text();
    // NetNewsWire sends the name as it is, so an `&` or a `+` in it is not what it is in a form.
    const asItIs = /(?:^|&)s=(.*)$/s.exec(body)?.[1] ?? '';
    const names = new Set([asItIs, new URLSearchParams(body).get('s') ?? '']);
    for (const title of [...names].map(folderTitleOf)) {
      if (title !== undefined) await editing.removeFolder(c.var.person, title);
    }
    return c.text('OK');
  });

  routes.route('/reader/api/0', api);
  routes.all('*', (c) => c.text('This is the address of ReaderWomp for apps.', 404));
  return routes;
}

const PROBLEM_TEXT: Record<AccessProblem, string> = {
  unknown: 'ReaderWomp does not know this app password.',
  refused: 'AuthWomp no longer lets ReaderWomp in for you. Open ReaderWomp to see what to do.',
  'not-ready': 'Your feeds are not here yet. Open ReaderWomp and finish setting it up.',
};

/** Opening it gets a new connection. */
const OPEN_IN_BROWSER = 'Open ReaderWomp in a browser to go on.';

const UNREAD_CHANGE = 'OpmlWomp saved this, but ReaderWomp could not read the list after that.';

/** Why adding an address gave an app no feed. */
const NO_FEED = {
  include: 'That address is a list of feeds. Your list now includes it.',
  choices: 'That address has several feeds. Add one of them by its address.',
};

const SIGN_IN_REFUSALS = {
  unknown: { status: 401, code: 'BadAuthentication' },
  refused: { status: 403, code: 'ServiceDisabled' },
  'not-ready': { status: 503, code: 'ServiceUnavailable' },
} as const;

async function formOf(c: Context): Promise<URLSearchParams> {
  return new URLSearchParams(await c.req.text());
}

function postIdsIn(form: URLSearchParams): number[] {
  return form
    .getAll('i')
    .map(postIdOf)
    .filter((id) => id !== undefined);
}
