import { html } from 'hono/html';

import { homeLayout, type Html } from './layout.ts';

/** What ReaderWomp is, for people who are not signed in. */
export function homePage(): Html {
  return homeLayout(
    'A feed reader that works like a mailbox',
    html`<h1 class="text-h2 md:text-h1 mb-4 font-bold tracking-tight">
        ReaderWomp is a feed reader that works like a mailbox
      </h1>
      <p class="mb-8">
        New posts arrive in one place, and you open them, read them and move on. OpmlWomp keeps the
        list of feeds you follow, and RiverWomp gathers their posts.
      </p>
      <p class="flex flex-wrap items-center gap-6">
        <a class="btn btn-primary" href="/auth/login?return_to=%2F">Sign in</a>
        <a class="link link-primary" href="https://wompland.com">wompland.com</a>
      </p>`,
  );
}
