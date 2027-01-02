import { html } from 'hono/html';

import { homeLayout, type Html } from './layout.ts';

/** What OpmlWomp is, for people who are not signed in, and for site owners who see it in their logs. */
export function homePage(userAgent: string): Html {
  return homeLayout(
    { title: 'Manage your OPML subscription lists' },
    html`<h1 class="text-h2 md:text-h1 mb-4 font-bold tracking-tight">
        OpmlWomp manages your OPML subscription lists
      </h1>
      <p class="mb-8">
        Paste any address and it finds the feed behind it, whether RSS, Atom or JSON, including the
        feeds for YouTube channels and playlists. Each list has its own address, so a feed reader
        can follow it.
      </p>
      <p class="mb-12 flex flex-wrap items-center gap-6">
        <a class="btn btn-primary" href="/auth/login?return_to=%2F">Sign in</a>
        <a class="link link-primary" href="https://wompland.com">wompland.com</a>
      </p>
      <section class="border-base-content flex flex-col gap-4 border-2 p-6">
        <h2 class="text-h3 font-bold">Seeing OpmlWomp in your logs?</h2>
        <p>
          Someone asked it to find the feeds on your site. It reads the page they gave, sometimes
          your front page, and the feeds those link to. It does this once, when they ask, and does
          not poll.
        </p>
        <p>It identifies itself as <code class="font-mono">${userAgent}</code>.</p>
        <p>
          Questions or problems:
          <a class="link link-primary" href="https://andrewshell.org/contact/"
            >andrewshell.org/contact</a
          >
        </p>
      </section>`,
  );
}
