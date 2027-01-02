import { html } from 'hono/html';

import type { TagMerge } from '../db/tags.ts';
import type { TagProblem } from '../errors.ts';
import { PIN_LIMITS } from '../pin.ts';
import { countPins } from './counts.ts';
import { formField } from './form-field.ts';
import { assetUrl, pageLayout, type Html } from './layout.ts';
import { KNOWN_TAGS, knownTagsList, tagField } from './tag-field.ts';

export interface MergeTagsForm {
  /** With commas in between. */
  sources: string;
  target: string;
  problem?: TagProblem;
}

export function mergeTagsPage({ sources, target, problem }: MergeTagsForm, tags: string[]): Html {
  const errorIn = (field: TagProblem['about']) =>
    problem?.about === field ? problem.message : undefined;
  return pageLayout(
    {
      title: 'Merge or rename tags',
      section: 'tags',
      head: html`<script type="module" src="${assetUrl('pin-form.js')}"></script>`,
    },
    html`<h1 class="text-h2 md:text-h1 mb-4 font-bold tracking-tight">Merge or rename tags</h1>
      <p class="mb-6 max-w-prose">
        Every pin that has one of the first tags gets the second in its place, and so do your
        private pins. You can check the change before it happens.
      </p>
      <form class="flex flex-col gap-5" method="get" action="/tags/merge/review">
        ${tagField({
          name: 'sources',
          label: 'Tags to replace',
          hint: 'Put commas between them.',
          value: sources,
          error: errorIn('sources'),
        })}
        ${formField({
          name: 'target',
          label: 'Replace with',
          hint: 'A tag you have, or a new name.',
          error: errorIn('target'),
          control: (attributes) =>
            html`<input
              class="input border-base-content aria-invalid:border-error w-full"
              value="${target}"
              maxlength="${PIN_LIMITS.tag}"
              list="${KNOWN_TAGS}"
              autocapitalize="none"
              autocomplete="off"
              required
              ${attributes}
            />`,
        })}
        <div class="flex gap-2">
          <button class="btn btn-primary" type="submit">Check the change</button>
          <a class="btn btn-ghost" href="/tags">Cancel</a>
        </div>
      </form>
      ${knownTagsList(tags)}`,
  );
}

/** Asks for a yes before the tags change. */
export function reviewMergePage({ sources, target, pins }: TagMerge): Html {
  const form = new URLSearchParams({ sources: sources.join(', '), target });
  return pageLayout(
    { title: 'Replace tags', section: 'tags' },
    html`<h1 class="text-h2 md:text-h1 mb-4 font-bold tracking-tight">Replace these tags?</h1>
      <p class="mb-4">
        This puts <strong>${target}</strong> in place of <strong>${sources.join(', ')}</strong> on
        ${countPins(pins)}.
      </p>
      <p class="mb-6">This counts your private pins too. You cannot undo this.</p>
      <form class="flex gap-2" method="post" action="/tags/merge">
        <input type="hidden" name="sources" value="${sources.join(', ')}" />
        <input type="hidden" name="target" value="${target}" />
        <button class="btn btn-error" type="submit">Replace tags</button>
        <a class="btn btn-ghost" href="/tags/merge?${form.toString()}">Go back</a>
      </form>`,
  );
}
