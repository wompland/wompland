import { html } from 'hono/html';

export type Html = ReturnType<typeof html>;

export interface LayoutProps {
  title: string;
  /** Anything else the page loads. */
  head?: Html;
}

/** A page anyone may open. It asks nothing about the session, so it can only offer to sign in. */
export function publicLayout(props: LayoutProps, body: Html): Html {
  return layout(props, html`<a class="btn btn-ghost btn-sm ml-auto" href="/">Sign in</a>`, body);
}

/** The homepage, which offers to sign in in its body. */
export function homeLayout(props: LayoutProps, body: Html): Html {
  return layout(props, html``, body);
}

/** A page for the person who is signed in, with their app menu. */
export function managementLayout(title: string, body: Html): Html {
  const head = html`<script type="module" src="/assets/app-menu.js"></script>`;
  return layout({ title, head }, appMenu(), body);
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
        class="border-base-content grid grid-cols-3 gap-1 border-b-2 p-3"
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
        <link rel="stylesheet" href="/assets/styles.css" />
        ${head ?? ''}
      </head>
      <body class="bg-base-100 text-body text-base-content min-h-screen">
        <header
          class="border-base-content flex flex-wrap items-center gap-x-8 border-b-2 px-4 py-2"
        >
          <a href="/" class="p-2">
            <img class="logo-light h-8 w-auto" src="/horizontal.svg" alt="RiverWomp" />
            <img class="logo-dark h-8 w-auto" src="/horizontal-reverse.svg" alt="RiverWomp" />
          </a>
          ${account}
        </header>
        <main class="mx-auto w-full max-w-3xl p-4 wrap-anywhere md:p-6">${body}</main>
      </body>
    </html>`;
}
