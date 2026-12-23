import type { NewOpmlList, OpmlListFeed, OpmlListFolder, PersonScope, Url } from '@wompland/domain';
import { TokenRefusedError, type FetchWithToken, type Grant } from '@wompland/oidc-client';
import { Hono } from 'hono';
import type { OidcEnv } from '@wompland/oidc-client';

import type { SignIn } from '../src/http/app.ts';

/** Sign-in is tested in @wompland/oidc-client. Here the `x-person` header says who is asking. */
export const headerSignIn: SignIn = {
  routes: new Hono<OidcEnv>().get('/auth/login', (c) => c.text('Sign in')),
  requireUser: async (c, next) => {
    const sub = c.req.header('x-person');
    if (!sub) return c.redirect('/auth/login');
    c.set('user', { sub, confirmedAt: 0 });
    await next();
  },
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
  /** The womps in its settings, which are the ones that a list can be shared with. */
  sharingWomps = ['https://river.example'];

  readonly forPerson = (grant: Grant, scope: PersonScope): FetchWithToken => {
    const person = grant.refreshToken.replace('connection of ', '');
    return (path, { method = 'GET', body = '' } = {}) => {
      if (this.refusal !== undefined) {
        return Promise.reject(new TokenRefusedError(this.refusal, 'refused'));
      }
      if (this.failure !== undefined) return Promise.resolve(this.failure.clone());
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

const slugOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]/g, '');

const refused = (status: number, error: string) =>
  Response.json({ error, message: 'No' }, { status });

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
