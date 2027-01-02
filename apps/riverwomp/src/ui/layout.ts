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

export interface LayoutProps {
  title: string;
  /** Anything else the page loads. */
  head?: Html;
}

/** The homepage, which offers to sign in in its body and runs no script. */
export function homeLayout(props: LayoutProps, body: Html): Html {
  return layout(props, html``, body);
}

/**
 * Every other page. Its header is the same for everyone, so public pages can be shared,
 * and holds both the app menu and a way to sign in. src/client/app-menu.ts shows the
 * one that fits.
 */
export function pageLayout({ title, head }: LayoutProps, body: Html): Html {
  const script = html`<script type="module" src="${assetUrl('app-menu.js')}"></script>`;
  return layout({ title, head: html`${head ?? ''}${script}` }, account(), body);
}

function account(): Html {
  return html`${appMenu()}
    <a class="btn btn-ghost btn-sm ml-auto" href="/auth/login" data-app-menu="sign-in" hidden
      >Sign in</a
    >`;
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

function layout({ title, head }: LayoutProps, account: Html, body: Html): Html {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${title} · RiverWomp</title>
        <link rel="icon" href="/favicon.ico" sizes="32x32" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/site.webmanifest" />
        <link rel="stylesheet" href="${assetUrl('styles.css')}" />
        ${head ?? ''}
      </head>
      <body class="bg-base-100 text-body text-base-content min-h-screen">
        <header
          class="border-base-content flex flex-wrap items-center gap-x-8 border-b-2 px-4 py-2"
        >
          <a href="/" class="-ml-2 p-2 sm:ml-0">
            <img class="logo-light h-8 w-auto" src="/horizontal.svg" alt="RiverWomp" />
            <img class="logo-dark h-8 w-auto" src="/horizontal-reverse.svg" alt="RiverWomp" />
          </a>
          ${account}
        </header>
        <main class="mx-auto w-full max-w-3xl p-4 wrap-anywhere md:p-6">${body}</main>
      </body>
    </html>`;
}
