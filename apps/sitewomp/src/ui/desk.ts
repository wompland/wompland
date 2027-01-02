import { html } from 'hono/html';

import type { Collection } from '../site-config.ts';
import {
  collectionLabel,
  collectionPath,
  heading,
  newLabel,
  siteLayout,
  type ShownSite,
} from './admin.ts';
import { entryPath } from './collection.ts';
import { entryRow, type EntrySummary } from './entry-summary.ts';
import { icon } from './icons.ts';
import type { Html } from './layout.ts';
import { POST_KINDS } from '../content/post-kinds.ts';

const LATEST = 6;

export interface DeskCollection {
  name: string;
  collection: Collection;
  /** From new to old. */
  entries: EntrySummary[];
}

/** Where a person starts: something new, or what they were working on. */
export function deskPage(shown: ShownSite, all: DeskCollection[], timeZone: string): Html {
  const { site } = shown;
  const posts = all.find(({ collection }) => collection.type === 'posts');
  const others = all.filter((one) => one !== posts);
  const rows = (one: DeskCollection, entries: EntrySummary[]) =>
    html`<ul class="border-base-content border-t-2">
      ${entries.map((entry) => entryRow(entry, entryPath(site.name, one.name, entry.name), timeZone))}
    </ul>`;
  const section = (title: string, one: DeskCollection, entries: EntrySummary[]) =>
    entries.length === 0
      ? ''
      : html`<section class="mb-10">
          <h2 class="text-h3 mb-3 font-bold">${title}</h2>
          ${rows(one, entries)}
        </section>`;
  const waiting = all.flatMap((one) => {
    const drafts = one.entries.filter(({ status }) => status === 'draft');
    return drafts.map((entry) => ({ one, entry }));
  });
  return siteLayout(
    { shown, place: 'desk', title: site.name },
    html`${heading('What are you making?')} ${posts && composer(shown, posts.name)}
      <div class="grid gap-x-10 xl:grid-cols-2">
        ${
          waiting.length === 0
            ? ''
            : html`<section class="mb-10">
                <h2 class="text-h3 mb-3 font-bold">Drafts</h2>
                <ul class="border-base-content border-t-2">
                  ${waiting
                    .slice(0, LATEST)
                    .map(({ one, entry }) =>
                      entryRow(entry, entryPath(site.name, one.name, entry.name), timeZone),
                    )}
                </ul>
              </section>`
        }
        ${
          posts &&
          html`${section(
            'Coming up',
            posts,
            posts.entries
              .filter(({ status }) => status === 'scheduled')
              .toReversed()
              .slice(0, LATEST),
          )}
          ${section(
            'Latest posts',
            posts,
            posts.entries
              .filter(({ status }) => status === 'published' || status === 'unlisted')
              .slice(0, LATEST),
          )}`
        }
        ${others.map((one) => collectionSection(shown, one, rows))}
      </div>`,
  );
}

/** Text becomes a note at once. A button opens it as another kind, with everything that kind has. */
function composer({ site }: ShownSite, collection: string): Html {
  const path = collectionPath(site.name, collection);
  return html`<form
    class="border-base-content mb-10 border-2"
    method="post"
    action="${path}/compose"
    data-composer
  >
    <label class="sr-only" for="compose">Write something, or paste an address</label>
    <textarea
      class="text-h3 field-sizing-content block min-h-32 w-full resize-none p-4 leading-normal outline-offset-0"
      id="compose"
      name="body"
      placeholder="Write something, or paste an address…"
    ></textarea>
    <div class="bg-base-200 border-base-content flex flex-wrap items-center gap-1 border-t-2 p-2">
      ${POST_KINDS.map(
        ({ id, label, purpose, relation }) =>
          html`<button
            class="btn btn-ghost btn-sm gap-2"
            type="submit"
            name="kind"
            value="${id}"
            title="${purpose}"
            ${relation && html`data-about-page`}
          >
            ${icon(id, 'h-4 w-4')} ${label}
          </button>`,
      )}
      <button
        class="btn btn-primary btn-sm ml-auto"
        type="submit"
        formaction="${path}/new"
        name="status"
        value="published"
        data-post-now
      >
        Post now
      </button>
    </div>
  </form>`;
}

function collectionSection(
  { site }: ShownSite,
  one: DeskCollection,
  rows: (one: DeskCollection, entries: EntrySummary[]) => Html,
): Html {
  const { name, collection, entries } = one;
  const path = collectionPath(site.name, name);
  const latest = entries.filter(({ status }) => status !== 'draft').slice(0, LATEST);
  return html`<section class="mb-10">
    <div class="mb-3 flex items-center justify-between gap-3">
      <h2 class="text-h3 font-bold">
        <a class="link link-primary" href="${path}">${collectionLabel(name, collection)}</a>
        <span class="text-small font-normal text-(--muted)">${entries.length}</span>
      </h2>
      <a class="btn btn-sm btn-outline border-base-content" href="${path}/new"
        >${icon('plus', 'h-4 w-4')} ${newLabel(collection)}</a
      >
    </div>
    ${latest.length === 0 ? html`<p class="text-(--muted)">Nothing here yet.</p>` : rows(one, latest)}
  </section>`;
}
