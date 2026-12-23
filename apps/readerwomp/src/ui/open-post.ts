import type { PostEnclosure } from '@wompland/domain';
import { html, raw } from 'hono/html';

import { queryOf } from '../list-address.ts';
import { contentMarkup } from '../post-content.ts';
import type { Post } from '../posts.ts';
import type { Calendar } from './calendar.ts';
import type { Html } from './layout.ts';

export interface OpenPostProps {
  feedTitle: string;
  calendar: Calendar;
}

/** What an open row has below it. The script gets the same markup from `/posts/<id>`. */
export function openPost(post: Post, { feedTitle, calendar }: OpenPostProps): Html {
  const { title, link, author, feedId, publishedAt, enclosure } = post;
  const feed = queryOf({ view: 'all', order: 'newest', scope: { kind: 'feed', feedId } });
  return html`<article>
    ${title !== null && html`<p class="open-title" dir="auto">${titleLink(title, link)}</p>`}
    <p class="open-about">
      <a class="link" href="/${feed}"><bdi>${feedTitle}</bdi></a>
      ${author !== null && html`<span>by <bdi>${author}</bdi></span>`}
      <time datetime="${publishedAt.toISOString()}">${calendar.moment(publishedAt)}</time>
    </p>
    <div class="content" dir="auto">${raw(contentMarkup(post.contentHtml))}</div>
    ${enclosure !== null && attachment(enclosure, post.contentHtml)}
  </article>`;
}

function titleLink(title: string, link: string | null): Html | string {
  if (link === null) return title;
  return html`<a href="${link}" target="_blank" rel="noopener noreferrer" data-original
    >${title}</a
  >`;
}

/** A file that came with the post. A picture that is in the text already is not shown again. */
function attachment({ url, type, length }: PostEnclosure, contentHtml: string): Html | '' {
  const kind = type?.split('/')[0];
  if (kind === 'image') {
    if (contentHtml.includes(url.replaceAll('&', '&amp;'))) return '';
    return html`<img
      class="attached-image"
      src="${url}"
      alt=""
      loading="lazy"
      referrerpolicy="no-referrer"
    />`;
  }
  return html`<div class="attachment">
    ${kind === 'audio' && html`<audio src="${url}" controls preload="none"></audio>`}
    ${kind === 'video' && html`<video src="${url}" controls preload="none"></video>`}
    <a class="link" href="${url}" target="_blank" rel="noopener noreferrer"
      >${attachmentName(kind)}${length !== null && length > 0 && `, ${megabytes(length)}`}</a
    >
  </div>`;
}

function attachmentName(kind: string | undefined): string {
  if (kind === 'audio') return 'Audio file';
  return kind === 'video' ? 'Video file' : 'Attached file';
}

const megabytes = (bytes: number) => `${Math.max(bytes / 1_000_000, 0.1).toFixed(1)} MB`;
