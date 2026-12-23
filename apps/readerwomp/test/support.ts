import type { OpmlListFeed, OpmlListFolder, PersonScope, Url } from '@wompland/domain';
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

  readonly forPerson = (grant: Grant, scope: PersonScope): FetchWithToken => {
    const person = grant.refreshToken.replace('connection of ', '');
    return (path, { method = 'GET', body = '' } = {}) => {
      if (this.refusal !== undefined) {
        return Promise.reject(new TokenRefusedError(this.refusal, 'refused'));
      }
      if (this.failure !== undefined) return Promise.resolve(this.failure.clone());
      const needed = method === 'GET' ? 'opmlwomp.lists.read' : 'opmlwomp.lists.write';
      if (scope !== needed) return Promise.resolve(refused(403, 'insufficient_scope'));
      const lists = (this.lists[person] ??= []);
      if (method === 'POST') return Promise.resolve(this.#create(lists, body));
      if (path === '/api/lists') return Promise.resolve(Response.json({ lists: lists.map(shown) }));
      const list = lists.find(({ id }) => path === `/api/lists/${id}`);
      return Promise.resolve(
        list === undefined ? refused(404, 'no-such-list') : Response.json(shown(list)),
      );
    };
  };

  #create(lists: StoredList[], body: string): Response {
    const { title } = JSON.parse(body) as { title: string };
    const slug = slugOf(title);
    if (slug === '') return refused(400, 'invalid-request');
    const existing = lists.find((list) => slugOf(list.title) === slug);
    if (existing?.title === title) return Response.json(shown(existing));
    if (existing !== undefined) return refused(409, 'taken');
    const list = { id: `list-${slug}`, title };
    lists.push(list);
    return Response.json(shown(list), { status: 201 });
  }
}

const slugOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]/g, '');

const refused = (status: number, error: string) =>
  Response.json({ error, message: 'No' }, { status });

const shown = ({ id, title, updatedAt, folders = [], feeds }: StoredList) => ({
  id,
  title,
  folders,
  feeds: feeds ?? [],
  includes: [],
  slug: slugOf(title),
  url: `https://opml.example/l/${id}.opml`,
  updatedAt: updatedAt ?? '2026-12-01T00:00:00.000Z',
  feedCount: feeds?.length ?? 1,
});
