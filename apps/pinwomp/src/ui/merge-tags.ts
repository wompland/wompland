import { html } from 'hono/html';

import type { TagProblem } from '../errors.ts';
import { PIN_LIMITS } from '../pin.ts';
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
      <p class="mb-6">
        Every pin that has one of the first tags gets the second in its place. This also changes
        your private pins, and you cannot undo it.
      </p>
      <form class="flex flex-col gap-5" method="post" action="/tags/merge">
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
          <button class="btn btn-primary" type="submit">Replace tags</button>
          <a class="btn btn-ghost" href="/tags">Cancel</a>
        </div>
      </form>
      ${knownTagsList(tags)}`,
  );
}
