import { html } from 'hono/html';

import manifest from '../../package.json' with { type: 'json' };

export type Html = ReturnType<typeof html>;

/**
 * A file vite builds into /assets, under a URL that changes with each release, so
 * browsers fetch the new one instead of keeping the copy from before a deploy.
 */
export function assetUrl(file: string): string {
  return `/assets/${file}?v=${manifest.version}`;
}

/** The homepage, which offers to sign in in its body and runs no script. */
export function homeLayout(title: string, body: Html): Html {
  return layout({ title, head: html``, account: html`` }, column(body));
}

/** Every other page but the reader, whose header holds the app menu. */
export function pageLayout(title: string, body: Html, script?: Html): Html {
  const head = html`${appMenuScript()}${script}`;
  return layout({ title, head, account: appMenu() }, column(body));
}

/** The reader takes the whole width, and brings its own `main`. */
export function readerLayout({ title, timeZone }: ReaderLayoutProps, body: Html): Html {
  // The script puts the sidebar as the person left it, so it goes before the page is first shown.
  const script = html`<script
    type="module"
    src="${assetUrl('reader.js')}"
    blocking="render"
  ></script>`;
  const head = html`${appMenuScript()}${script}`;
  const skipLink = html`<a class="skip-link btn btn-primary" href="#posts">Skip to the posts</a>`;
  return layout({ title, head, account: appMenu(), timeZone, skipLink }, body);
}

export interface ReaderLayoutProps {
  title: string;
  /** The one that days and times on the page are in. */
  timeZone: string;
}

function appMenuScript(): Html {
  return html`<script type="module" src="${assetUrl('app-menu.js')}"></script>`;
}

function column(body: Html): Html {
  return html`<main class="mx-auto w-full max-w-3xl p-4 wrap-anywhere md:p-6">${body}</main>`;
}

/**
 * Every womp the person may use, then who is signed in and a way out. The script
 * src/client/app-menu.ts fills it in and shows the button. The browser closes it on
 * Escape or a click elsewhere.
 */
function appMenu(): Html {
  const dots = [4, 12, 20].flatMap((y) =>
    [4, 12, 20].map((x) => html`<circle cx="${x}" cy="${y}" r="2" />`),
  );
  return html`<button
      type="button"
      class="btn btn-square btn-ghost btn-sm ml-auto"
      popovertarget="app-menu"
      aria-label="Apps and account"
      data-app-menu="button"
      hidden
    >
      <svg viewBox="0 0 24 24" class="h-5 w-5 fill-current" aria-hidden="true">${dots}</svg>
    </button>
    <nav
      id="app-menu"
      popover="auto"
      aria-label="Apps and account"
      class="border-base-content bg-base-100 text-base-content fixed inset-auto top-18 right-4 max-h-[calc(100vh-6rem)] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto border-2"
    >
      <ul
        class="border-base-content grid grid-cols-3 gap-1 border-b-2 p-2"
        data-app-menu="apps"
        hidden
      ></ul>
      <div class="text-small flex items-center justify-between gap-4 px-4 py-3">
        <span class="min-w-0 break-words" data-app-menu="name"></span>
        <a class="link" href="/settings">Settings</a>
        <form method="post" action="/auth/logout">
          <button type="submit" class="btn btn-sm btn-outline border-base-content">Sign out</button>
        </form>
      </div>
    </nav>`;
}

interface LayoutParts {
  title: string;
  head: Html;
  account: Html;
  timeZone?: string;
  /** The first thing on the page that the Tab key reaches. */
  skipLink?: Html;
}

function layout({ title, head, account, timeZone, skipLink }: LayoutParts, body: Html): Html {
  return html`<!doctype html>
    <html lang="en" ${timeZone === undefined ? '' : html`data-time-zone="${timeZone}"`}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${title} · ReaderWomp</title>
        <link rel="icon" href="/favicon.ico" sizes="32x32" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/site.webmanifest" />
        <link rel="stylesheet" href="${assetUrl('styles.css')}" />
        ${head}
      </head>
      <body class="bg-base-100 text-body text-base-content min-h-screen">
        ${skipLink}
        <header
          class="border-base-content flex flex-wrap items-center gap-x-8 border-b-2 px-4 py-2"
        >
          <a href="/" class="-ml-2 p-2 sm:ml-0">
            <img class="logo-light h-8 w-auto" src="/horizontal.svg" alt="ReaderWomp" />
            <img class="logo-dark h-8 w-auto" src="/horizontal-reverse.svg" alt="ReaderWomp" />
          </a>
          ${account}
        </header>
        ${body}
      </body>
    </html>`;
}
