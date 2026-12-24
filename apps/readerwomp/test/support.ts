import type {
  FolderChoice,
  NewOpmlList,
  NewOpmlListFeed,
  OpmlListFeed,
  OpmlListFeedChanges,
  OpmlListFolder,
  PersonScope,
  Url,
} from '@wompland/domain';
import { TokenRefusedError, type FetchWithToken, type Grant } from '@wompland/oidc-client';
import { Hono } from 'hono';
import type { OidcEnv } from '@wompland/oidc-client';

import type { SignIn } from '../src/http/app.ts';

/** Sign-in is tested in @wompland/oidc-client. Here the `x-person` header says who is asking, and a womp's
 * token is `Bearer <scope> for <account id>`. */
export const headerSignIn: SignIn = {
  routes: new Hono<OidcEnv>().get('/auth/login', (c) => c.text('Sign in')),
  requireUser: async (c, next) => {
    const sub = c.req.header('x-person');
    if (!sub) return c.redirect('/auth/login');
    c.set('user', { sub, confirmedAt: 0 });
    await next();
  },
  requirePersonToken: (scope) => async (c, next) => {
    const [token, sub] = (c.req.header('authorization') ?? '').split(' for ');
    if (!token?.startsWith('Bearer ') || sub === undefined) return c.text('No', 401);
    if (!token.split(' ').includes(scope)) return c.text('Not that', 403);
    c.set('caller', { sub, clientId: 'opmlwomp' });
    return next();
  },
  connectsWomps: true,
  connectSilently: () => Promise.resolve(undefined),
  signedIn: (c) => Promise.resolve(Boolean(c.req.header('x-person'))),
};

export interface StoredList {
  id: string;
  title: string;
  /** A list is public without it. */
  private?: boolean;
  /** The addresses of the womps that may read it while it is private. */
  sharedWith?: string[];
  updatedAt?: string;
  folders?: OpmlListFolder[];
  feeds?: OpmlListFeed[];
}

/** A feed at `url` as OpmlWomp has it in a list, in the folder with the id `folderId` if any. */
export function listFeed(url: string, folderId: string | null = null): OpmlListFeed {
  return { id: `list feed ${url}`, title: `Title of ${url}`, feedUrl: url as Url, folderId };
}

/**
 * OpmlWomp's API as apps/opmlwomp/docs/API.md describes it, for the parts ReaderWomp uses.
 * A person's refresh token is `connection of <person>`.
 */
export class FakeOpmlWomp {
  readonly lists: Record<string, StoredList[]> = {};
  /** What AuthWomp refuses every token with, when set. */
  refusal: string | undefined;
  /** What OpmlWomp answers everything with, when set. */
  failure: Response | undefined;
  /** Whether it makes changes, and does not answer what only reads. */
  isUnreadable = false;
  /** The womps in its settings, which are the ones that a list can be shared with. */
  sharingWomps = ['https://river.example'];
  /** Addresses where OpmlWomp finds no feed. */
  readonly emptyAddresses = new Set<string>();
  /** Addresses of sites that have several feeds, with the addresses of those. */
  readonly sites = new Map<string, string[]>();
  /** Addresses of lists of feeds, which a list then includes. */
  readonly listAddresses = new Set<string>();
  #lastId = 0;

  readonly forPerson = (grant: Grant, scope: PersonScope): FetchWithToken => {
    const person = grant.refreshToken.replace('connection of ', '');
    return (path, { method = 'GET', body = '' } = {}) => {
      if (this.refusal !== undefined) {
        return Promise.reject(new TokenRefusedError(this.refusal, 'refused'));
      }
      if (this.failure !== undefined) return Promise.resolve(this.failure.clone());
      if (this.isUnreadable && method === 'GET') return Promise.reject(new Error('timeout'));
      const sharedId = /^\/api\/lists\/([^/]+)\/shares$/.exec(path)?.[1];
      const change = sharedId === undefined ? 'opmlwomp.lists.write' : 'opmlwomp.lists.share';
      if (scope !== (method === 'GET' ? 'opmlwomp.lists.read' : change)) {
        return Promise.resolve(refused(403, 'insufficient_scope'));
      }
      const lists = (this.lists[person] ??= []);
      if (sharedId !== undefined) {
        const list = lists.find(({ id }) => id === sharedId);
        return Promise.resolve(this.#share(list, body));
      }
      const [, listId, part, partId] =
        /^\/api\/lists\/([^/]+)\/(feeds|folders)(?:\/([^/]+))?$/.exec(path) ?? [];
      const edited = lists.find(({ id }) => id === listId);
      if (part !== undefined) {
        if (edited === undefined) return Promise.resolve(refused(404, 'no-such-list'));
        const edit = { method, id: decodeURIComponent(partId ?? ''), body };
        const change = part === 'feeds' ? this.#changeFeeds : this.#changeFolders;
        return Promise.resolve(change(edited, edit));
      }
      if (method === 'POST') return Promise.resolve(this.#create(lists, body));
      if (path === '/api/lists') return Promise.resolve(Response.json({ lists: lists.map(shown) }));
      const list = lists.find(({ id }) => path === `/api/lists/${id}`);
      return Promise.resolve(
        list === undefined ? refused(404, 'no-such-list') : Response.json(shown(list)),
      );
    };
  };

  /** Whether the womp at `wompUrl` gets the list at the address `listUrl`. */
  isReadableFor(wompUrl: string, listUrl: string): boolean {
    const list = Object.values(this.lists)
      .flat()
      .find((one) => shown(one).url === listUrl);
    if (list === undefined) return false;
    return !list.private || (list.sharedWith ?? []).includes(wompUrl);
  }

  #share(list: StoredList | undefined, body: string): Response {
    const { url } = JSON.parse(body) as { url: string };
    if (list === undefined) return refused(404, 'no-such-list');
    if (!this.sharingWomps.includes(url)) return refused(422, 'unknown-womp');
    list.sharedWith = [...new Set([...(list.sharedWith ?? []), url])];
    return Response.json({ name: 'RiverWomp', url }, { status: 201 });
  }

  readonly #changeFeeds = (list: StoredList, { method, id, body }: Edit): Response => {
    const feeds = (list.feeds ??= []);
    if (method === 'DELETE') {
      list.feeds = feeds.filter((feed) => feed.id !== id);
      return new Response(null, { status: 204 });
    }
    if (method === 'PATCH') {
      const feed = feeds.find((one) => one.id === id);
      if (feed === undefined) return refused(404, 'no-such-feed');
      const { title, folder } = JSON.parse(body) as OpmlListFeedChanges;
      if (title?.trim() === '') return refused(400, 'invalid-request');
      if (title !== undefined) feed.title = title;
      if (folder !== undefined) feed.folderId = folder && this.#folderFor(list, folder);
      return Response.json(feed);
    }
    const { address, folder } = JSON.parse(body) as NewOpmlListFeed;
    if (this.emptyAddresses.has(address)) return refused(422, 'nothing-found');
    if (this.listAddresses.has(address)) return Response.json({ kind: 'include' }, { status: 201 });
    const found = this.sites.get(address);
    if (found !== undefined) {
      const choices = found.map((feedUrl) => ({ title: `Title of ${feedUrl}`, feedUrl }));
      return Response.json({ kind: 'choices', choices });
    }
    const known = feeds.find(({ feedUrl }) => feedUrl === address);
    if (known !== undefined) {
      const isFiled = known.folderId === null && folder !== undefined;
      if (isFiled) known.folderId = this.#folderFor(list, folder);
      return Response.json({ kind: 'feed', outcome: isFiled ? 'filed' : 'kept', feed: known });
    }
    const feed = listFeed(address, folder ? this.#folderFor(list, folder) : null);
    feeds.push(feed);
    return Response.json({ kind: 'feed', outcome: 'added', feed }, { status: 201 });
  };

  readonly #changeFolders = (list: StoredList, { method, id, body }: Edit): Response => {
    const folders = (list.folders ??= []);
    if (method === 'DELETE') {
      list.folders = folders.filter((folder) => folder.id !== id);
      for (const feed of list.feeds ?? []) if (feed.folderId === id) feed.folderId = null;
      return new Response(null, { status: 204 });
    }
    const { title } = JSON.parse(body) as { title: string };
    if (title.trim() === '') return refused(400, 'invalid-request');
    if (method === 'POST') {
      this.#folderFor(list, { title });
      return Response.json(folders.find((folder) => folder.title === title));
    }
    if (folders.some((folder) => folder.title === title)) return refused(409, 'taken');
    const folder = folders.find((one) => one.id === id);
    if (folder === undefined) return refused(404, 'no-such-folder');
    folder.title = title;
    return Response.json(folder);
  };

  #folderFor(list: StoredList, folder: FolderChoice): string {
    if ('id' in folder) return folder.id;
    const folders = (list.folders ??= []);
    const known = folders.find(({ title }) => title === folder.title);
    if (known !== undefined) return known.id;
    const id = `folder-${++this.#lastId}`;
    folders.push({ id, title: folder.title });
    return id;
  }

  #create(lists: StoredList[], body: string): Response {
    const { title, private: isPrivate = false } = JSON.parse(body) as NewOpmlList;
    const slug = slugOf(title);
    if (slug === '') return refused(400, 'invalid-request');
    const existing = lists.find((list) => slugOf(list.title) === slug);
    if (existing?.title === title && Boolean(existing.private) === isPrivate)
      return Response.json(shown(existing));
    if (existing !== undefined) return refused(409, 'taken');
    const list = { id: `list-${slug}`, title, private: isPrivate };
    lists.push(list);
    return Response.json(shown(list), { status: 201 });
  }
}

interface Edit {
  method: string;
  id: string;
  body: string;
}

const slugOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]/g, '');

const refused = (status: number, error: string) =>
  Response.json({ error, message: `OpmlWomp says ${error}` }, { status });

const shown = ({
  id,
  title,
  updatedAt,
  folders = [],
  feeds,
  sharedWith = [],
  ...list
}: StoredList) => ({
  id,
  title,
  folders,
  feeds: feeds ?? [],
  includes: [],
  private: list.private ?? false,
  sharedWith: sharedWith.map((url) => ({ name: 'RiverWomp', url })),
  slug: slugOf(title),
  url: `https://opml.example/l/${id}.opml`,
  updatedAt: updatedAt ?? '2026-12-01T00:00:00.000Z',
  feedCount: feeds?.length ?? 1,
});
