import { html, raw } from 'hono/html';

import { queryOf, startOf, type ShownList } from '../list-address.ts';
import { startOfText } from '../post-content.ts';
import type { PostList } from '../post-list.ts';
import type { Post } from '../posts.ts';
import type { Calendar } from './calendar.ts';
import { feedIcon } from './feed-icon.ts';
import type { Html } from './layout.ts';
import { openPost } from './open-post.ts';
import { symbol } from './symbols.ts';

export interface PostListProps {
  shown: ShownList;
  list: PostList;
  titleOfFeed: (feedId: number) => string;
  calendar: Calendar;
}

/**
 * Rows under a heading for each day, then a link to the posts after them. The script adds what is
 * behind that link when someone comes near it.
 */
export function postRows(props: PostListProps): Html {
  const { shown, list, calendar } = props;
  const days = Map.groupBy(list.posts, ({ publishedAt }) => calendar.dayKey(publishedAt));
  return html`${[...days].map(([key, posts]) => day(key, posts, props))}
  ${
    list.next &&
    html`<p class="more" data-more>
      <a class="btn btn-outline" href="/${queryOf({ ...startOf(shown), after: list.next })}"
        >More posts</a
      >
    </p>`
  }`;
}

function day(key: string, posts: Post[], props: PostListProps): Html {
  return html`<section class="day" data-day="${key}">
    <h2 class="day-name">${props.calendar.dayName(posts[0]!.publishedAt)}</h2>
    <ul role="list">
      ${posts.map((post) => row(post, props))}
    </ul>
  </section>`;
}

/** The buttons are parts of the form `marks`, so they work without the script. */
function row(post: Post, props: PostListProps): Html {
  const { shown, titleOfFeed, calendar } = props;
  const { id, feedId, isRead, isStarred, publishedAt } = post;
  const feedTitle = titleOfFeed(feedId);
  const isOpen = shown.openPost === id;
  const content = `post-${id}-content`;
  return html`<li
    class="post"
    id="post-${id}"
    data-post="${id}"
    data-feed="${feedId}"
    ${isRead ? 'data-read' : ''}
    ${isStarred ? 'data-starred' : ''}
    ${isOpen ? 'data-open' : ''}
  >
    <div class="post-row">
      ${mark({ name: isRead ? 'unread' : 'read', post: id, what: 'read', isOn: isRead })}
      ${mark({ name: isStarred ? 'unstar' : 'star', post: id, what: 'starred', isOn: isStarred })}
      <span class="post-feed">${feedIcon(feedId)}<bdi class="truncate">${feedTitle}</bdi></span>
      <h3 class="post-title" dir="auto">
        <button
          class="post-toggle"
          form="marks"
          formaction="/open"
          name="post"
          value="${isOpen ? '' : id}"
          data-toggle
          aria-expanded="${String(isOpen)}"
          aria-controls="${content}"
        >
          <span class="sr-only unread-only">Unread: </span>${titleOf(post)}
        </button>
      </h3>
      <time
        class="post-time"
        datetime="${publishedAt.toISOString()}"
        title="${calendar.moment(publishedAt)}"
        >${calendar.time(publishedAt)}</time
      >
      ${post.link !== null && originalLink(post.link)}
    </div>
    <div class="post-content" id="${content}" ${isOpen ? '' : 'hidden'}>
      ${isOpen ? openPost(post, { feedTitle, calendar }) : ''}
    </div>
  </li>`;
}

interface MarkProps {
  /** What pressing it now does. The form sends it. */
  name: 'read' | 'unread' | 'star' | 'unstar';
  post: number;
  what: 'read' | 'starred';
  isOn: boolean;
}

function mark({ name, post, what, isOn }: MarkProps): Html {
  return html`<button
    class="post-button post-${what}"
    form="marks"
    name="${name}"
    value="${post}"
    data-mark="${what}"
    aria-pressed="${String(isOn)}"
    aria-label="${what === 'read' ? 'Read' : 'Starred'}"
  >
    ${what === 'read' ? html`<span class="read-dot"></span>` : symbol('star')}
  </button>`;
}

function originalLink(link: string): Html {
  return html`<a
    class="post-button post-original"
    href="${link}"
    target="_blank"
    rel="noopener noreferrer"
    data-original
    aria-label="Original, in a new tab"
    >${symbol('original')}</a
  >`;
}

function titleOf({ title, contentHtml }: Post): Html | string {
  const text = title ?? startOfText(contentHtml);
  return text.trim() === '' ? raw('<i>Post without text</i>') : text;
}
