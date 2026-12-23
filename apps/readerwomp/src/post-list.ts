import type { PostRepository } from './db/posts.ts';
import type { ShownList } from './list-address.ts';
import type { PersonId } from './person.ts';
import type { PostPage, PostPosition } from './posts.ts';

export const POSTS_PER_PAGE = 50;

export interface PostList extends PostPage {
  /** Whether the list has posts before the first one here. */
  startsLater: boolean;
}

/**
 * The part of a list that a page shows. The open post is always in it, also when it is read by now
 * and the list has only unread posts. When it is further down than the first part, the list starts
 * with it, so a reload finds it again however far someone was.
 */
export function postList(
  posts: Pick<PostRepository, 'page' | 'byIds'>,
  person: PersonId,
  { openPost, ...request }: ShownList,
): PostList {
  const page = posts.page(person, { ...request, limit: POSTS_PER_PAGE });
  const startsLater = request.after !== undefined;
  const [open] = openPost === undefined ? [] : posts.byIds(person, [openPost]);
  if (open === undefined || page.posts.some(({ id }) => id === open.id)) {
    return { ...page, startsLater };
  }
  const compare = inOrder(request.order);
  if (page.next === undefined || compare(open, page.next) < 0) {
    return { ...page, posts: [...page.posts, open].sort(compare), startsLater };
  }
  const rest = posts.page(person, { ...request, after: open, limit: POSTS_PER_PAGE });
  return { ...rest, posts: [open, ...rest.posts], startsLater: true };
}

function inOrder(order: ShownList['order']): (a: PostPosition, b: PostPosition) => number {
  const sign = order === 'oldest' ? 1 : -1;
  return (a, b) => sign * (a.publishedAt.getTime() - b.publishedAt.getTime() || a.id - b.id);
}
