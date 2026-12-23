import type { OidcEnv } from '@wompland/oidc-client';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { normalized } from '../joined-feeds.ts';
import { UnreadChangeError, type Added, type FeedChanges } from '../list-editing.ts';
import { EditRefusedError } from '../opml-lists.ts';
import { personId, type PersonId } from '../person.ts';
import type { FollowedFeed } from '../posts.ts';
import { nextStep } from '../setup.ts';
import { subscriptionsOf } from '../subscriptions.ts';
import type { Html } from '../ui/layout.ts';
import {
  chooseFeedsPage,
  deleteFolderPage,
  editFeedPage,
  editFolderPage,
  removeFeedPage,
  type OwnFolder,
} from '../ui/subscription-forms.ts';
import {
  ownFolderOf,
  ownFolders,
  refusalNotice,
  subscriptionsPage,
  type Done,
  type SubscriptionsPageProps,
} from '../ui/subscriptions.ts';
import { notSaved } from '../ui/sync-status.ts';
import { webAddress } from '../web-address.ts';
import type { AppDeps } from './app.ts';
import { formText } from './form-text.ts';
import { listsProblemOf } from './lists-problem-of.ts';
import { pageCsp, setPageHeaders } from './page-headers.ts';
import { syncStatusOf } from './sync-status-of.ts';

type PersonContext = Context<OidcEnv>;

/** Why a change was not made: `error` when what the person typed is wrong, or else `failure`. */
type Refusal = { error: string; failure?: undefined } | { error?: undefined; failure: Html };

const PAGE = '/subscriptions';

const number = z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
/** What the address of the page says about the last step. Nothing in it is shown as it is. */
const doneQuery = z.object({
  done: z.enum([
    'added',
    'filed',
    'kept',
    'saved',
    'removed',
    'chosen',
    'included',
    'folder-added',
    'folder-saved',
    'folder-deleted',
    'unread',
  ]),
  feed: number.optional(),
  /** The folder that was chosen for a feed that is in another one. */
  folder: z.string().optional(),
  added: number.default(0),
  refused: number.default(0),
});
type DoneQuery = z.input<typeof doneQuery>;

/** Where a person adds, moves, renames and removes feeds and folders. OpmlWomp keeps them. */
export function subscriptionRoutes({ store, config, editing }: AppDeps): Hono<OidcEnv> {
  const { posts, setups, syncs } = store;
  const personOf = (c: PersonContext) => personId(c.var.user.sub);

  const send = (c: Context, body: Html, status: 200 | 422 | 503 = 200) => {
    setPageHeaders(c, pageCsp(config.signIn.issuer));
    return c.html(body, status);
  };

  const listPage = (person: PersonId, props: Partial<SubscriptionsPageProps> = {}): Html =>
    subscriptionsPage({
      sync: syncStatusOf(store, person, config),
      hasList: syncs.list(person) !== undefined,
      listUrl: `${config.opmlWompUrl}/lists/${setups.of(person).listId}`,
      ...props,
    });

  const goBack = (c: Context, done: DoneQuery) => {
    const said = Object.entries(done).filter(([, value]) => value !== undefined);
    const query = new URLSearchParams(said.map(([name, value]) => [name, String(value)]));
    return c.redirect(`${PAGE}?${query.toString()}`, 303);
  };

  /** Answers with what `change` gives, or with the page that `retry` makes when it is refused. */
  const change = async (
    c: Context,
    { make, retry }: { make: () => Promise<Response>; retry: (why: Refusal) => Html },
  ): Promise<Response> => {
    try {
      return await make();
    } catch (error) {
      if (error instanceof UnreadChangeError) {
        return goBack(c, { done: 'unread', refused: error.refused });
      }
      if (error instanceof EditRefusedError) return send(c, retry({ error: error.message }), 422);
      return send(c, retry({ failure: notSaved(listsProblemOf(error)) }), 503);
    }
  };

  /** A feed of the person's own list, by ReaderWomp's number. */
  const ownFeed = (c: PersonContext): FollowedFeed | undefined => {
    const id = Number(c.req.param('id'));
    const feeds = posts.followedFeeds(personOf(c));
    return feeds.find((feed) => feed.id === id && feed.listFeedId !== null);
  };
  /** A folder of the person's own list, by OpmlWomp's id. */
  const ownFolder = (c: PersonContext): OwnFolder | undefined =>
    subscriptionsOf(store, personOf(c)).folders.find(
      (folder): folder is OwnFolder => folder.listFolderId === c.req.param('id'),
    );
  /** The list, for a feed or folder that left it while its page was open. */
  const goneFrom = (c: PersonContext, { error, failure }: Refusal): Html =>
    listPage(personOf(c), { failure: failure ?? refusalNotice(error) });

  const doneAt = (c: PersonContext): Done | undefined => {
    const query = doneQuery.safeParse(c.req.query()).data;
    if (query === undefined) return undefined;
    const { done, feed: feedId = 0, folder, added, refused } = query;
    const person = personOf(c);
    switch (done) {
      case 'kept': {
        const feed = posts.followedFeeds(person).find(({ id }) => id === feedId);
        const isThere = ownFolders(subscriptionsOf(store, person)).some((o) => o.title === folder);
        const isElsewhere = feed !== undefined && ownFolderOf(feed) !== folder;
        return feed && { what: done, feed, moveTo: isThere && isElsewhere ? folder : undefined };
      }
      case 'added':
      case 'filed':
      case 'saved':
      case 'removed': {
        const feed = posts.feed(person, feedId);
        return feed && { what: done, feed };
      }
      case 'chosen':
        return { what: done, added, refused };
      case 'unread':
        return { what: done, refused };
      default:
        return { what: done };
    }
  };

  const showAdded = (
    c: PersonContext,
    added: Added,
    folder: string | undefined,
  ): Response | Promise<Response> => {
    switch (added.kind) {
      case 'feed': {
        const { id: feed, outcome } = added;
        return goBack(c, { done: outcome, feed, ...(outcome === 'kept' && { folder }) });
      }
      case 'include':
        return goBack(c, { done: 'included' });
      case 'choices': {
        const listed = new Set(
          posts
            .followedFeeds(personOf(c))
            .filter(({ listFeedId }) => listFeedId !== null)
            .map(({ url }) => url),
        );
        const found = added.choices.map((choice) => ({
          ...choice,
          isListed: listed.has(normalized(choice.feedUrl)),
        }));
        return send(c, chooseFeedsPage({ found, folder: folder ?? '' }));
      }
    }
  };

  const routes = new Hono<OidcEnv>();

  routes.use(`${PAGE}/*`, async (c: PersonContext, next) => {
    if (nextStep(setups.of(personOf(c))) !== undefined) return c.redirect('/setup', 303);
    await next();
  });

  routes.get(PAGE, (c) => send(c, listPage(personOf(c), { done: doneAt(c) })));

  routes.post(`${PAGE}/feeds`, async (c) => {
    const person = personOf(c);
    const [address, folder] = [await formText(c, 'address'), await formText(c, 'folder')];
    return change(c, {
      make: async () => {
        const wanted = folder || undefined;
        return showAdded(c, await editing.add(person, address, wanted), wanted);
      },
      retry: ({ error, failure }) => listPage(person, { add: { address, folder, error }, failure }),
    });
  });

  routes.post(`${PAGE}/feeds/chosen`, async (c) => {
    const person = personOf(c);
    const { feed } = await c.req.parseBody({ all: true });
    const chosen = [feed].flat().flatMap((url) => webAddress.safeParse(url).data ?? []);
    if (chosen.length === 0) return c.redirect(PAGE, 303);
    const folder = (await formText(c, 'folder')) || undefined;
    return change(c, {
      make: async () => {
        const feeds = chosen.map((url) => ({ url, title: undefined, folder }));
        const refused = await editing.importFeeds(person, feeds);
        return goBack(c, { done: 'chosen', added: feeds.length - refused, refused });
      },
      retry: (why) => goneFrom(c, why),
    });
  });

  routes.get(`${PAGE}/feeds/:id/edit`, (c) => {
    const feed = ownFeed(c);
    if (feed === undefined) return c.redirect(PAGE);
    const folders = ownFolders(subscriptionsOf(store, personOf(c)));
    const shown = { title: feed.title, folder: ownFolderOf(feed) ?? '' };
    return send(c, editFeedPage({ feed, folders, shown, typed: shown, failure: undefined }));
  });

  /** A form that lacks a field, such as the one that only moves a feed, leaves that as it is. */
  routes.post(`${PAGE}/feeds/:id/edit`, async (c) => {
    const person = personOf(c);
    const id = Number(c.req.param('id'));
    const form = await c.req.parseBody();
    const [title, folder] = [changedField(form, 'title'), changedField(form, 'folder')];
    if (title === undefined && folder === undefined) return c.redirect(PAGE, 303);
    const changes: FeedChanges = {
      ...(title !== undefined && { title }),
      ...(folder !== undefined && { folder: folder || null }),
    };
    return change(c, {
      make: async () => {
        await editing.changeFeed(person, id, changes);
        return goBack(c, { done: 'saved', feed: id });
      },
      retry: (why) => {
        const feed = ownFeed(c);
        if (feed === undefined) return goneFrom(c, why);
        const folders = ownFolders(subscriptionsOf(store, person));
        const now = { title: feed.title, folder: ownFolderOf(feed) ?? '' };
        // A field that was left alone shows what is there now, such as the new name of a folder.
        const shown = {
          title: title === undefined ? now.title : (shownField(form, 'title') ?? now.title),
          folder: folder === undefined ? now.folder : (shownField(form, 'folder') ?? now.folder),
        };
        const typed = { title: title ?? now.title, folder: folder ?? now.folder };
        const { error, failure } = why;
        return editFeedPage({ feed, folders, shown, typed, error, failure });
      },
    });
  });

  routes.get(`${PAGE}/feeds/:id/remove`, (c) => {
    const feed = ownFeed(c);
    if (feed === undefined) return c.redirect(PAGE);
    return send(c, removeFeedPage({ feed, failure: undefined }));
  });

  routes.post(`${PAGE}/feeds/:id/remove`, (c) => {
    const id = Number(c.req.param('id'));
    return change(c, {
      make: async () => {
        await editing.removeFeed(personOf(c), id);
        return goBack(c, { done: 'removed', feed: id });
      },
      retry: (why) => {
        const feed = ownFeed(c);
        if (feed === undefined || why.failure === undefined) return goneFrom(c, why);
        return removeFeedPage({ feed, failure: why.failure });
      },
    });
  });

  routes.post(`${PAGE}/folders`, async (c) => {
    const person = personOf(c);
    const title = await formText(c, 'title');
    return change(c, {
      make: async () => {
        await editing.addFolder(person, title);
        return goBack(c, { done: 'folder-added' });
      },
      retry: ({ error, failure }) => listPage(person, { newFolder: { title, error }, failure }),
    });
  });

  routes.get(`${PAGE}/folders/:id/edit`, (c) => {
    const folder = ownFolder(c);
    if (folder === undefined) return c.redirect(PAGE);
    const { title } = folder;
    return send(c, editFolderPage({ folder, shown: title, title, failure: undefined }));
  });

  routes.post(`${PAGE}/folders/:id/edit`, async (c) => {
    const folder = ownFolder(c);
    if (folder === undefined) return send(c, goneFrom(c, NO_SUCH_FOLDER), 422);
    const form = await c.req.parseBody();
    const title = changedField(form, 'title');
    if (title === undefined) return c.redirect(PAGE, 303);
    const shown = shownField(form, 'title') ?? folder.title;
    return change(c, {
      make: async () => {
        await editing.renameFolder(personOf(c), folder.title, title);
        return goBack(c, { done: 'folder-saved' });
      },
      retry: ({ error, failure }) => editFolderPage({ folder, shown, title, error, failure }),
    });
  });

  const feedCountOf = (c: PersonContext, { title }: OwnFolder) =>
    posts.followedFeeds(personOf(c)).filter((feed) => ownFolderOf(feed) === title).length;

  routes.get(`${PAGE}/folders/:id/delete`, (c) => {
    const folder = ownFolder(c);
    if (folder === undefined) return c.redirect(PAGE);
    const feedCount = feedCountOf(c, folder);
    return send(c, deleteFolderPage({ folder, feedCount, failure: undefined }));
  });

  routes.post(`${PAGE}/folders/:id/delete`, async (c) => {
    const folder = ownFolder(c);
    // It is gone already, such as when the form is sent twice.
    if (folder === undefined) return goBack(c, { done: 'folder-deleted' });
    return change(c, {
      make: async () => {
        await editing.removeFolder(personOf(c), folder.title);
        return goBack(c, { done: 'folder-deleted' });
      },
      retry: (why) => {
        if (why.failure === undefined) return goneFrom(c, why);
        return deleteFolderPage({
          folder,
          feedCount: feedCountOf(c, folder),
          failure: why.failure,
        });
      },
    });
  });

  return routes;
}

type Form = Record<string, unknown>;

/** What a form showed in a field when it was opened. See `shownInput`. */
function shownField(form: Form, name: string): string | undefined {
  const shown = form[`shown-${name}`];
  return typeof shown === 'string' ? shown : undefined;
}

/**
 * What the person put in a field. A field that they left alone can be old by now, and saving it would
 * undo what was changed elsewhere since.
 */
function changedField(form: Form, name: string): string | undefined {
  const value = form[name];
  return typeof value === 'string' && value !== shownField(form, name) ? value : undefined;
}

const NO_SUCH_FOLDER: Refusal = { error: 'Your list has no such folder.' };
