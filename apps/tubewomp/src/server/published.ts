import { Hono } from 'hono';
import type { Pipe } from '../core/pipe.ts';
import type { Published, Store } from './store.ts';
import type { Runner } from './runner.ts';

/**
 * Serves published bodies at /p/:slug. It is also the request trigger
 * dispatcher: a stale body is rerun before it is served.
 */
export function publishedRoutes(store: Store, runner: Runner): Hono {
  return new Hono().get('/:slug', async (c) => {
    const slug = c.req.param('slug');
    const pipe = store.findPipeBySlug(slug);
    if (pipe === undefined) return c.text(`Nothing is published at ${slug}`, 404);
    if (isStale(pipe, store.findPublished(slug), new Date())) {
      await runner.request(pipe.id, 'request');
    }
    const published = store.findPublished(slug);
    if (published === undefined) return c.text(`${slug} has not been published yet`, 404);
    return c.body(published.body, 200, {
      'content-type': published.contentType,
      'last-modified': new Date(published.updatedAt).toUTCString(),
    });
  });
}

export function isStale(pipe: Pipe, published: Published | undefined, now: Date): boolean {
  const ageMs =
    published === undefined ? Infinity : now.getTime() - Date.parse(published.updatedAt);
  return pipe.triggers.some(
    (trigger) => trigger.type === 'request' && ageMs >= trigger.maxAgeSeconds * 1000,
  );
}
