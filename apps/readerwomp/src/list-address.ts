import { z } from 'zod';

import type { PostPageRequest, PostPosition, PostScope } from './posts.ts';

/** A list of posts as a page shows it. Its address says all of this, so a reload shows it again. */
export interface ShownList extends Pick<PostPageRequest, 'view' | 'scope' | 'order' | 'after'> {
  /** The id of the open post. */
  openPost?: number | undefined;
}

const id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);

/** Anything that is missing or makes no sense counts as not given, because people edit addresses. */
const querySchema = z.object({
  view: z.enum(['unread', 'starred', 'all']).catch('unread'),
  order: z.enum(['newest', 'oldest']).catch('newest'),
  feed: id.optional().catch(undefined),
  folder: z.string().min(1).optional().catch(undefined),
  after: z
    .string()
    .regex(/^-?\d{1,15}-\d{1,15}$/)
    .transform(positionFrom)
    .optional()
    .catch(undefined),
  post: id.optional().catch(undefined),
});

export function shownListAt(query: URLSearchParams): ShownList {
  const { view, order, feed, folder, after, post } = querySchema.parse(Object.fromEntries(query));
  return { view, order, scope: scopeFrom(feed, folder), after, openPost: post };
}

/** The query that `shownListAt` reads, with its question mark if there is anything to say. */
export function queryOf({ view, order, scope, after, openPost }: ShownList): string {
  const query = new URLSearchParams();
  if (view !== 'unread') query.set('view', view);
  if (order !== 'newest') query.set('order', order);
  if (scope.kind === 'feed') query.set('feed', String(scope.feedId));
  if (scope.kind === 'folder') query.set('folder', scope.title);
  if (after !== undefined) query.set('after', `${after.publishedAt.getTime()}-${after.id}`);
  if (openPost !== undefined) query.set('post', String(openPost));
  return query.size === 0 ? '' : `?${query.toString()}`;
}

/** The same list from its first post, with no post open. */
export function startOf({ view, scope, order }: ShownList): ShownList {
  return { view, scope, order };
}

function scopeFrom(feedId: number | undefined, title: string | undefined): PostScope {
  if (feedId !== undefined) return { kind: 'feed', feedId };
  if (title !== undefined) return { kind: 'folder', title };
  return { kind: 'everything' };
}

/** The time can be before 1970, and then has a minus of its own. */
function positionFrom(text: string): PostPosition {
  const end = text.lastIndexOf('-');
  return { publishedAt: new Date(Number(text.slice(0, end))), id: Number(text.slice(end + 1)) };
}
