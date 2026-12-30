import type { OidcEnv } from '@wompland/oidc-client';
import { Hono, type Context } from 'hono';

import type { Store } from '../db/store.ts';
import { shownListAt, type ShownList } from '../list-address.ts';
import { listPageUrl } from '../opml-lists.ts';
import type { PersonId } from '../person.ts';
import { postList } from '../post-list.ts';
import type { Subscriptions } from '../posts.ts';
import { nextStep } from '../setup.ts';
import { Calendar } from '../ui/calendar.ts';
import type { Html } from '../ui/layout.ts';
import { openPost } from '../ui/open-post.ts';
import { postRows } from '../ui/post-list.ts';
import { readerPage, type MarkedRead } from '../ui/reader.ts';
import type { AppDeps } from './app.ts';
import { connectFailureOf } from './connect-failure-of.ts';
import { readerCsp, setPageHeaders } from './page-headers.ts';
import { personOf } from './person-context.ts';
import { id, moment } from './reader-request.ts';
import { hasEnded, syncAfterConnecting } from './sync-after-connecting.ts';
import { syncStatusOf } from './sync-status-of.ts';
import { timeZoneOf } from './time-zone.ts';

type Posts = Store['posts'];

/** Shows someone's posts: the reader, more rows of a list, and one post. */
export function readerPostRoutes({ store, config, signIn, syncs }: AppDeps): Hono<OidcEnv> {
  const { posts, setups } = store;
  const send = (c: Context, body: Html) => {
    setPageHeaders(c, readerCsp(config.signIn.issuer));
    return c.html(body);
  };

  const routes = new Hono<OidcEnv>();

  routes.get('/', async (c, next) => {
    const person = personOf(c);
    const setup = setups.of(person);
    if (setup.listId === undefined || nextStep(setup) !== undefined) return next();
    const shown = shownListAt(new URL(c.req.url).searchParams);
    await syncAfterConnecting(store, syncs, person);
    const sync = syncStatusOf(store, person, config);
    const connecting = hasEnded(sync.state) && (await signIn.connectSilently(c));
    if (connecting) return connecting;
    if (!isFollowed(shown, sync.subscriptions)) return c.redirect('/');
    const timeZone = timeZoneOf(c);
    const page = readerPage({
      shown,
      sync,
      listUrl: listPageUrl(config.opmlWompUrl, setup.listId),
      timeZone,
      list: postList(posts, person, shown),
      titleOfFeed: titlesOfFeeds(posts, person, sync.subscriptions),
      calendar: new Calendar(timeZone, new Date()),
      markedRead: markedReadAt(posts, person, c.req.query('marked')),
      connectFailure: connectFailureOf(c),
    });
    return send(c, page);
  });

  /** The next rows of a list, without the page around them. */
  routes.get('/posts', (c) => {
    const person = personOf(c);
    const shown = shownListAt(new URL(c.req.url).searchParams);
    const rows = postRows({
      shown,
      list: postList(posts, person, shown),
      titleOfFeed: titlesOfFeeds(posts, person, { feeds: posts.followedFeeds(person) }),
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
    const feedTitle = titlesOfFeeds(posts, person, { feeds: [] })(post.feedId);
    const calendar = new Calendar(timeZoneOf(c), new Date());
    return send(c, openPost(post, { feedTitle, calendar }));
  });

  return routes;
}

/** Gives the title of a feed by its id. */
function titlesOfFeeds(
  posts: Posts,
  person: PersonId,
  { feeds }: Pick<Subscriptions, 'feeds'>,
): (feedId: number) => string {
  const titles = new Map(feeds.map(({ id, title }) => [id, title]));
  // A starred post can be of a feed that left the list.
  return (feedId: number) => titles.get(feedId) ?? posts.feed(person, feedId)?.title ?? '';
}

/** What the person just marked as read at once, so that the page can offer to undo it. */
function markedReadAt(
  posts: Posts,
  person: PersonId,
  query: string | undefined,
): MarkedRead | undefined {
  const at = moment.optional().catch(undefined).parse(query);
  if (at === undefined) return undefined;
  const marked = posts.countMarkedRead(person, at);
  return marked === 0 ? undefined : { at, posts: marked };
}

/** Whether the list still has the feed or folder. A bookmark can name one that is gone. */
function isFollowed({ scope }: ShownList, { feeds, folders }: Subscriptions): boolean {
  if (scope.kind === 'feed') return feeds.some(({ id }) => id === scope.feedId);
  if (scope.kind === 'folder') return folders.some(({ title }) => title === scope.title);
  return true;
}
