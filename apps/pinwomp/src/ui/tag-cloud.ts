import { html } from 'hono/html';

import type { TagCount } from '../db/tags.ts';
import { pinQueryString, type PinQuery } from '../pin-query.ts';
import { countPins } from './counts.ts';
import { pageLayout, type Html } from './layout.ts';

export interface TagCloudProps {
  counts: TagCount[];
  /** How many pins have no tag. */
  untagged: number;
  unreadOnly: boolean;
}

const SIZES = ['text-small', 'text-body', 'text-h3', 'text-h2', 'text-h1'];

export function tagCloudPage({ counts, untagged, unreadOnly }: TagCloudProps): Html {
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
    { title: 'Tags', section: 'tags' },
    html`<div class="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 class="text-h2 md:text-h1 font-bold tracking-tight">Tags</h1>
        <a class="btn btn-sm btn-outline border-base-content" href="/tags/merge"
          >Merge or rename tags</a
        >
      </div>
      <ul class="text-small mb-6 flex flex-wrap gap-x-6 gap-y-2">
        ${choice('/tags', 'All pins', !unreadOnly)}
        ${choice('/tags?show=unread', 'Pins to read', unreadOnly)}
        ${
          untagged === 0
            ? ''
            : html`<li>
                <a class="link link-primary" href="${pinsWith({ untagged: true })}"
                  >${countPins(untagged)} without tags</a
                >
              </li>`
        }
      </ul>
      ${
        counts.length === 0
          ? html`<p>No tags here yet. You give tags to a pin when you add or edit it.</p>`
          : html`<ul class="flex flex-wrap items-baseline gap-x-5 gap-y-3">
              ${counts.map(
                ({ tag, pins }) =>
                  html`<li>
                    <a class="link link-hover ${sizeOf(pins)}" href="${pinsWith({ tag })}"
                      >${tag}</a
                    >
                    <span class="text-label text-(--muted)" aria-label="${countPins(pins)}"
                      >${pins}</span
                    >
                  </li>`,
              )}
            </ul>`
      }`,
  );
}

const choice = (address: string, name: string, isCurrent: boolean): Html =>
  html`<li>
    <a
      class="link link-hover aria-[current]:font-bold aria-[current]:underline"
      href="${address}"
      ${isCurrent ? html`aria-current="true"` : ''}
      >${name}</a
    >
  </li>`;

/**
 * Gives a count its text size by its rank among the different counts. By the count itself, one tag
 * with very many pins would make all others equally small.
 */
function sizes(counts: TagCount[]): (pins: number) => string {
  const ranks = [...new Set(counts.map(({ pins }) => pins))].sort((a, b) => a - b);
  const steps = Math.max(SIZES.length, ranks.length) - 1;
  return (pins) => SIZES[Math.round((ranks.indexOf(pins) / steps) * (SIZES.length - 1))] ?? '';
}
