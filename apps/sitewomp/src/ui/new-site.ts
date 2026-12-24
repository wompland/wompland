import { html } from 'hono/html';

import { pageHeading } from './heading.ts';
import { pageLayout, type Html } from './layout.ts';

export type NewSiteErrors = Partial<Record<'name' | 'repository', string>>;

export interface NewSiteProps {
  name: string;
  repository: string;
  errors: NewSiteErrors;
}

export function newSitePage({ name, repository, errors }: NewSiteProps): Html {
  return pageLayout(
    'Add a site',
    html`${pageHeading('Add a site')}
      <form method="post" action="/new">
        ${field({
          id: 'repository',
          label: 'Repository',
          value: repository,
          hint: 'Its address on GitHub, such as https://github.com/ada/blog.',
          error: errors.repository,
        })}
        ${field({
          id: 'name',
          label: 'Name',
          value: name,
          hint: 'It becomes the first part of the site’s address, and cannot change later.',
          error: errors.name,
        })}
        <button class="btn btn-primary" type="submit">Add site</button>
      </form>`,
  );
}

interface FieldProps {
  id: string;
  label: string;
  value: string;
  hint: string;
  error: string | undefined;
}

function field({ id, label, value, hint, error }: FieldProps): Html {
  return html`<div class="mb-5 flex flex-col gap-1">
    <label class="caps-label" for="${id}">${label}</label>
    <input
      class="input aria-invalid:border-error w-full"
      id="${id}"
      name="${id}"
      value="${value}"
      autocomplete="off"
      autocapitalize="none"
      spellcheck="false"
      required
      aria-describedby="${id}-hint"
      ${error === undefined ? '' : html`aria-invalid="true"`}
    />
    <p id="${id}-hint" class="text-small ${error === undefined ? 'text-(--muted)' : 'text-error'}">
      ${error ?? hint}
    </p>
  </div>`;
}
