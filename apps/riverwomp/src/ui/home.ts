import { html } from 'hono/html';

import { homeLayout, type Html } from './layout.ts';

/** What RiverWomp is, for people who are not signed in, and for site owners who see it in their logs. */
export function homePage(userAgent: string): Html {
  return homeLayout(
    { title: 'A river-of-news feed reader' },
    html`<h1 class="text-h2 md:text-h1 mb-4 font-bold tracking-tight">
        RiverWomp is a <span class="whitespace-nowrap">river-of-news</span> feed reader
      </h1>
      <p class="mb-8">
        It reads the feeds in the OPML lists people follow and shows the newest items first, as
        one stream.
      </p>
      <p class="mb-12 flex flex-wrap items-center gap-6">
        <a class="btn btn-primary" href="/auth/login?return_to=%2F">Sign in</a>
        <a class="link link-primary" href="https://wompland.com">wompland.com</a>
      </p>
      <section class="border-base-content flex flex-col gap-4 border-2 p-6">
        <h2 class="text-h3 font-bold">Seeing RiverWomp in your logs?</h2>
        <p>
          RiverWomp polls the feeds that people subscribed to, about every 30 minutes. It sends
          <code class="font-mono whitespace-nowrap">If-None-Match</code> and
          <code class="font-mono whitespace-nowrap">If-Modified-Since</code>, and it backs off when a server answers
          429 or 503 with <code class="font-mono whitespace-nowrap">Retry-After</code>.
        </p>
        <p>It identifies itself as <code class="font-mono">${userAgent}</code>.</p>
        <p>
          Like other feed readers, it acts for its subscribers and doesn’t read robots.txt.
          To stop it polling a feed, answer that feed’s URL with
          <code class="font-mono whitespace-nowrap">410 Gone</code>.
        </p>
        <p>
          Questions or problems:
          <a class="link link-primary" href="https://andrewshell.org/contact/">andrewshell.org/contact</a>
        </p>
      </section>`,
  );
}
