import type { PublishedOpmlList, Url } from '@wompland/domain';
import type { OidcClient } from '@wompland/oidc-client';
import { Hono } from 'hono';
import { formats } from '../core/formats/index.ts';
import { publishedPath } from '../core/published-path.ts';
import type { OwnerId, Store } from './store.ts';
import { ownerId } from './store.ts';

/** What other womps may ask TubeWomp for, on behalf of a person signed in to them. */
export function sharedRoutes(
  store: Store,
  signIn: Pick<OidcClient, 'appUrl' | 'bearerSubject'>,
): Hono {
  return new Hono().get('/opml-lists', async (c) => {
    c.header('cache-control', 'no-store');
    const sub = await signIn.bearerSubject(c);
    if (sub === undefined) return c.json({ error: 'Send a WompLand access token' }, 401);
    return c.json({ lists: opmlListsOf(store, ownerId(sub), signIn.appUrl) });
  });
}

function opmlListsOf(store: Store, owner: OwnerId, appUrl: string): PublishedOpmlList[] {
  const publicName = store.publicNameOf(owner);
  return store.listPublished(owner, formats.opml.contentType).map(({ slug, body }) => ({
    title: formats.opml.parse(body).title || slug,
    slug,
    url: new URL(publishedPath(publicName, slug), appUrl).href as Url,
  }));
}
