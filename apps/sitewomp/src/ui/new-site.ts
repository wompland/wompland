import { pageHeading } from '@wompland/pages';
import { html } from 'hono/html';

import { field } from './field.ts';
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
        <div class="flex gap-2">
          <button class="btn btn-primary" type="submit">Add site</button>
          <a class="btn btn-ghost" href="/">Cancel</a>
        </div>
      </form>`,
  );
}
