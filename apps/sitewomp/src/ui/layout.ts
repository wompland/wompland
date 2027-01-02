import { html } from 'hono/html';

import manifest from '../../package.json' with { type: 'json' };
import { icon } from './icons.ts';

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

/** Every other page, whose header holds the app menu. `isWaiting` shows it again when that ends. */
export function pageLayout(title: string, body: Html, { isWaiting = false } = {}): Html {
  const head = html`${script('app-menu.js')}${isWaiting ? script('waiting.js') : ''}`;
  return layout({ title, head, account: appMenu() }, column(body));
}

export interface AdminPage {
  title: string;
  /** The names of the scripts that the page needs besides the app menu. */
  scripts?: string[];
  /** The nonce of the styles that the Markdown editor makes. */
  nonce?: string | undefined;
  sidebar: Html;
}

/** A page of the admin of one site, with its parts at the side. On a phone, a button opens them. */
export function adminLayout(page: AdminPage, body: Html): Html {
  const { title, scripts = [], nonce, sidebar } = page;
  const head = html`${['app-menu.js', ...scripts].map(script)}${
    nonce === undefined ? '' : html`<meta name="style-nonce" content="${nonce}" />`
  }`;
  const menuButton = html`<label
    for="site-menu"
    class="btn btn-square btn-ghost btn-sm -ml-2 sm:ml-0 lg:hidden"
    aria-label="Open the menu of the site"
    >${icon('menu')}</label
  >`;
  return layout(
    { title, head, account: appMenu(), start: menuButton },
    html`<div class="drawer lg:drawer-open">
      <input id="site-menu" type="checkbox" class="drawer-toggle" aria-label="Menu of the site" />
      <div class="drawer-content min-w-0">
        <main class="mx-auto w-full max-w-6xl p-4 wrap-anywhere md:px-8 md:py-6">${body}</main>
      </div>
      <div class="drawer-side z-20 lg:h-[calc(100vh-4.25rem)]">
        <label for="site-menu" class="drawer-overlay" aria-label="Close the menu"></label>
        ${sidebar}
      </div>
    </div>`,
  );
}

function script(file: string): Html {
  return html`<script type="module" src="${assetUrl(file)}"></script>`;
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
  /** Before the logo. */
  start?: Html;
}

function layout({ title, head, account, start }: LayoutParts, body: Html): Html {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${title} · SiteWomp</title>
        <link rel="icon" href="/favicon.ico" sizes="32x32" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/site.webmanifest" />
        <link rel="stylesheet" href="${assetUrl('styles.css')}" />
        ${head}
      </head>
      <body class="bg-base-100 text-body text-base-content min-h-screen">
        <header
          class="border-base-content flex flex-wrap items-center gap-x-2 border-b-2 px-4 py-2"
        >
          ${start ?? ''}
          <a href="/" class="-ml-2 p-2 sm:ml-0">
            <img class="logo-light h-8 w-auto" src="/horizontal.svg" alt="SiteWomp" />
            <img class="logo-dark h-8 w-auto" src="/horizontal-reverse.svg" alt="SiteWomp" />
          </a>
          ${account}
        </header>
        ${body}
      </body>
    </html>`;
}
