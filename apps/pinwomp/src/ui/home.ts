import { html } from 'hono/html';

import { homeLayout, type Html } from './layout.ts';

/** What PinWomp is, for people who are not signed in, and for site owners who see it in their logs. */
export function homePage(userAgent: string): Html {
  return homeLayout(
    { title: 'Keep the pages you want to find again' },
    html`<h1 class="text-h2 text-balance md:text-h1 mb-4 font-bold tracking-tight">
        PinWomp keeps the pages you want to find again
      </h1>
      <p class="mb-8 max-w-prose">
        Save a page from your browser with one click. Tag it, mark it to read later, and search for
        it when you need it. Your pins are only for you. You can bring yours from Pinboard, and take
        them with you again.
      </p>
      <p class="mb-12 flex flex-wrap items-center gap-6">
        <a class="btn btn-primary" href="/auth/login?return_to=%2F">Sign in</a>
        <a class="link link-primary" href="https://wompland.com">wompland.com</a>
      </p>
      <section class="border-base-content flex flex-col gap-4 border-2 p-6">
        <h2 class="text-h3 font-bold">Seeing PinWomp in your logs?</h2>
        <p>
          Someone is saving a page of yours. PinWomp reads that page for its title and description.
          It does this when they save it, and does not poll.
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
