import type { OidcEnv } from '@wompland/oidc-client';
import { untraced } from '@wompland/telemetry';
import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

import { queryOf, shownListAt, startOf, type ShownList } from '../list-address.ts';
import { personId, type PersonId } from '../person.ts';
import { postList } from '../post-list.ts';
import type { Subscriptions } from '../posts.ts';
import type { FeedIcon } from '../rivers.ts';
import { nextStep } from '../setup.ts';
import { DAY_MS, MINUTE_MS } from '../time.ts';
import { Calendar, isTimeZone } from '../ui/calendar.ts';
import type { Html } from '../ui/layout.ts';
import { letterIcon } from '../ui/letter-icon.ts';
import { openPost } from '../ui/open-post.ts';
import { postRows } from '../ui/post-list.ts';
import { readerPage, type MarkedRead } from '../ui/reader.ts';
import type { AppDeps } from './app.ts';
import { readerCsp, setPageHeaders } from './page-headers.ts';
import { syncStatusOf } from './sync-status-of.ts';

/** A first sync takes longer than anyone waits. It goes on after the answer. */
const REFRESH_WAIT_MS = 8_000;
/** src/client/reader/time-zone.ts sets it. */
const TIME_ZONE_COOKIE = 'readerwomp_zone';

type PersonContext = Context<OidcEnv>;

const id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const moment = z.coerce
  .number()
  .int()
  .nonnegative()
  .max(8.64e15)
  .transform((ms) => new Date(ms));

/** The ids that a form names under one word, such as `read=12&read=13`. */
const ids = z.preprocess((value) => (value === undefined ? [] : [value].flat()), z.array(id));
const marksSchema = z.object({ read: ids, unread: ids, star: ids, unstar: ids });

/** The posts of someone who has set ReaderWomp up, and everything they do with them. */
export function readerRoutes({ store, config, syncs, icons }: AppDeps): Hono<OidcEnv> {
  const { posts, setups } = store;
  const personOf = (c: PersonContext) => personId(c.var.user.sub);

  const send = (c: Context, body: Html) => {
    setPageHeaders(c, readerCsp(config.signIn.issuer));
    return c.html(body);
  };

  const titlesOfFeeds = (person: PersonId, { feeds }: Pick<Subscriptions, 'feeds'>) => {
    const titles = new Map(feeds.map(({ id, title }) => [id, title]));
    // A starred post can be of a feed that left the list.
    return (feedId: number) => titles.get(feedId) ?? posts.feed(person, feedId)?.title ?? '';
  };

  const markedReadAt = (person: PersonId, query: string | undefined): MarkedRead | undefined => {
    const at = moment.optional().catch(undefined).parse(query);
    if (at === undefined) return undefined;
    const marked = posts.countMarkedRead(person, at);
    return marked === 0 ? undefined : { at, posts: marked };
  };

  const routes = new Hono<OidcEnv>();

  routes.get('/', (c, next) => {
    const person = personOf(c);
    const setup = setups.of(person);
    if (nextStep(setup) !== undefined || setup.riverId === undefined) return next();
    const shown = shownListAt(new URL(c.req.url).searchParams);
    const sync = syncStatusOf(store, person);
    if (!isFollowed(shown, sync.subscriptions)) return Promise.resolve(c.redirect('/'));
    const timeZone = timeZoneOf(c);
    const page = readerPage({
      shown,
      sync,
      timeZone,
      list: postList(posts, person, shown),
      titleOfFeed: titlesOfFeeds(person, sync.subscriptions),
      calendar: new Calendar(timeZone, new Date()),
      listUrl: `${config.opmlWompUrl}/lists/${setup.listId}`,
      markedRead: markedReadAt(person, c.req.query('marked')),
    });
    return Promise.resolve(send(c, page));
  });

  /** The next rows of a list, without the page around them. */
  routes.get('/posts', (c) => {
    const person = personOf(c);
    const shown = shownListAt(new URL(c.req.url).searchParams);
    const rows = postRows({
      shown,
      list: postList(posts, person, shown),
      titleOfFeed: titlesOfFeeds(person, { feeds: posts.followedFeeds(person) }),
      calendar: new Calendar(timeZoneOf(c), new Date()),
    });
    return send(c, rows);
  });

  /** One post as an open row shows it. Reading it here marks nothing, so it can be asked for early. */
  routes.get('/posts/:id', (c) => {
    const person = personOf(c);
    const postId = id.optional().catch(undefined).parse(c.req.param('id'));
    const [post] = postId === undefined ? [] : posts.byIds(person, [postId]);
    if (post === undefined) return c.notFound();
    const feedTitle = titlesOfFeeds(person, { feeds: [] })(post.feedId);
    const calendar = new Calendar(timeZoneOf(c), new Date());
    return send(c, openPost(post, { feedTitle, calendar }));
  });

  /** How many posts of a list came after the page that asks was loaded. */
  routes.get('/new-posts', (c) => {
    const since = moment.parse(c.req.query('since'));
    const { view, scope } = shownListAt(new URL(c.req.url).searchParams);
    const receivedSince = new Date(since.getTime() + 1);
    const arrived = posts.ids(personOf(c), { view, scope, receivedSince });
    c.header('Cache-Control', 'no-store');
    return c.json({ count: arrived.length });
  });

  /** The script sends no `back`, and gets no page. */
  routes.post('/marks', async (c) => {
    const person = personOf(c);
    const form = await c.req.parseBody({ all: true });
    const { read, unread, star, unstar } = marksSchema.parse(form);
    const now = new Date();
    store.transaction(() => {
      posts.setRead(person, read, true, now);
      posts.setRead(person, unread, false, now);
      posts.setStarred(person, star, true, now);
      posts.setStarred(person, unstar, false, now);
    });
    if (form.back === undefined) return c.body(null, 204);
    const [marked] = [...read, ...unread, ...star, ...unstar];
    return c.redirect(`${addressOf(shownListIn(form.back))}#post-${marked}`, 303);
  });

  /** Opens a post for someone without the script, or closes it when it names none. */
  routes.post('/open', async (c) => {
    const { back, post } = await c.req.parseBody();
    const openPost = id.optional().catch(undefined).parse(post);
    const shown = { ...shownListIn(back), openPost };
    if (openPost === undefined) return c.redirect(addressOf(shown), 303);
    posts.setRead(personOf(c), [openPost], true, new Date());
    return c.redirect(`${addressOf(shown)}#post-${openPost}`, 303);
  });

  routes.post('/read-all', async (c) => {
    const { back, until, marked } = await c.req.parseBody();
    const shown = startOf(shownListIn(back));
    const now = new Date();
    posts.markAllRead(personOf(c), shown.scope, moment.parse(until), now);
    // Marking nothing must not take away the undo of the time before.
    const undoable =
      posts.countMarkedRead(personOf(c), now) === 0 && marked ? marked : now.getTime();
    const query = queryOf(shown);
    return c.redirect(
      `/${query}${query === '' ? '?' : '&'}marked=${moment.parse(undoable).getTime()}`,
      303,
    );
  });

  routes.post('/read-all/undo', async (c) => {
    const { back, marked } = await c.req.parseBody();
    posts.undoMarkAllRead(personOf(c), moment.parse(marked));
    return c.redirect(addressOf(shownListIn(back)), 303);
  });

  routes.post('/refresh', async (c) => {
    const { back } = await c.req.parseBody();
    const sync = untraced(() => syncs.sync(personOf(c)));
    await Promise.race([sync, delay(REFRESH_WAIT_MS, undefined, { ref: false })]);
    return c.redirect(addressOf(startOf(shownListIn(back))), 303);
  });

  /** The icon of a feed the person has, or a letter in its place. */
  routes.get('/icons/:feed', async (c) => {
    const person = personOf(c);
    const feedId = id.optional().catch(undefined).parse(c.req.param('feed'));
    const feed = feedId === undefined ? undefined : posts.feed(person, feedId);
    if (feed === undefined) return c.notFound();
    const { connection } = setups.of(person);
    const icon: FeedIcon =
      connection === undefined ? { kind: 'unknown' } : await icons.of(connection, feed.url);
    c.header('Cache-Control', `private, max-age=${ICON_MAX_AGE_SECONDS[icon.kind]}`);
    c.header('X-Content-Type-Options', 'nosniff');
    // The bytes are a stranger's, so a browser may show them as this image and do nothing else.
    c.header('Content-Security-Policy', "default-src 'none'; sandbox");
    if (icon.kind === 'image') return c.body(icon.bytes, 200, { 'Content-Type': icon.type });
    return c.body(letterIcon(feed), 200, { 'Content-Type': 'image/svg+xml' });
  });

  routes.onError((error, c) => {
    if (error instanceof z.ZodError) return c.text('ReaderWomp does not understand this.', 400);
    throw error;
  });

  return routes;
}

const ICON_MAX_AGE_SECONDS = {
  image: DAY_MS / 1000,
  none: DAY_MS / 1000,
  unknown: (5 * MINUTE_MS) / 1000,
};

const addressOf = (shown: ShownList) => `/${queryOf(shown)}`;

/** The list that a form was sent from. Reading it first makes sure that nobody is sent elsewhere. */
const shownListIn = (back: unknown): ShownList =>
  shownListAt(new URLSearchParams(typeof back === 'string' ? back : ''));

/** Whether the list still has the feed or folder. A bookmark can name one that is gone. */
function isFollowed({ scope }: ShownList, { feeds, folders }: Subscriptions): boolean {
  if (scope.kind === 'feed') return feeds.some(({ id }) => id === scope.feedId);
  if (scope.kind === 'folder') return folders.some(({ title }) => title === scope.title);
  return true;
}

function timeZoneOf(c: Context): string {
  const name = getCookie(c, TIME_ZONE_COOKIE) ?? '';
  return isTimeZone(name) ? name : 'UTC';
}
