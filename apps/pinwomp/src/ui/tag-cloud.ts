import { html } from 'hono/html';

import type { TagCount } from '../db/tags.ts';
import { pinQueryString, type PinQuery } from '../pin-query.ts';
import { choiceButtons } from './choice-buttons.ts';
import { countPins } from './counts.ts';
import { pageLayout, type Html } from './layout.ts';

export interface TagCloudProps {
  counts: TagCount[];
  /** How many pins have no tag. */
  untagged: number;
  unreadOnly: boolean;
  /** What the person just did. */
  notice: string | undefined;
}

const SIZES = ['text-small', 'text-body', 'text-h3', 'text-h2'];

export function tagCloudPage({ counts, untagged, unreadOnly, notice }: TagCloudProps): Html {
  const pinsWith = (filter: Partial<PinQuery>) =>
    `/pins${pinQueryString({
      show: unreadOnly ? 'unread' : 'all',
      sort: 'newest',
      view: 'expanded',
      page: 1,
      ...filter,
    })}`;
  const sizeOf = sizes(counts);
  return pageLayout(
    { title: 'Tags', section: 'tags', notice },
    html`<div class="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 class="text-h2 md:text-h1 font-bold tracking-tight">Tags</h1>
        <a class="btn btn-sm btn-outline text-small border-base-content" href="/tags/merge"
          >Merge or rename tags</a
        >
      </div>
      <div class="text-small mb-6 flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
        ${choiceButtons('Count', [
          { name: 'All pins', address: '/tags', isCurrent: !unreadOnly },
          { name: 'Pins to read', address: '/tags?show=unread', isCurrent: unreadOnly },
        ])}
        ${
          untagged === 0
            ? ''
            : html`<a class="link link-primary" href="${pinsWith({ untagged: true })}"
                >${countPins(untagged)} without tags</a
              >`
        }
      </div>
      ${
        counts.length === 0
          ? emptyNote(unreadOnly)
          : html`<ul class="flex flex-wrap items-baseline gap-x-5 gap-y-3">
              ${counts.map(
                ({ tag, pins }) =>
                  html`<li>
                    <a class="link link-primary ${sizeOf(pins)}" href="${pinsWith({ tag })}"
                      >${tag}</a
                    >
                    <span class="text-label text-(--muted)" aria-hidden="true">${pins}</span>
                    <span class="sr-only">${countPins(pins)}</span>
                  </li>`,
              )}
            </ul>`
      }`,
  );
}

const emptyNote = (unreadOnly: boolean): Html =>
  unreadOnly
    ? html`<p>None of your pins to read has a tag.</p>`
    : html`<p>No tags here yet. You give tags to a pin when you add or edit it.</p>`;

/**
 * Gives a count its text size by its rank among the different counts. By the count itself, one tag
 * with very many pins would make all others equally small.
 */
function sizes(counts: TagCount[]): (pins: number) => string {
  const ranks = [...new Set(counts.map(({ pins }) => pins))].sort((a, b) => a - b);
  const steps = Math.max(SIZES.length, ranks.length) - 1;
  return (pins) => SIZES[Math.round((ranks.indexOf(pins) / steps) * (SIZES.length - 1))] ?? '';
}
