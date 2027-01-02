import { pageHeading } from '@wompland/pages';
import { html } from 'hono/html';

import { homeLayout, type Html } from './layout.ts';

/** What SiteWomp is, for people who are not signed in. */
export function homePage(): Html {
  return homeLayout(
    'Save a change, and it is live',
    html`${pageHeading('SiteWomp puts your website live in seconds')}
      <p class="mb-8">
        Save a change, and SiteWomp builds the site and puts it live. Your files and their history
        stay in your own git repository.
      </p>
      <p class="flex flex-wrap items-center gap-6">
        <a class="btn btn-primary" href="/auth/login?return_to=%2F">Sign in</a>
        <a class="link link-primary" href="https://wompland.com">wompland.com</a>
      </p>`,
  );
}
