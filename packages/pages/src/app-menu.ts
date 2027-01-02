import { html } from 'hono/html';

import type { Html } from './html.ts';

/**
 * Every womp the person may use, then who is signed in, `links` and a way out. The script
 * client/app-menu.ts fills it in and shows the button. The browser closes it on Escape or
 * a click elsewhere.
 */
export function appMenu(links?: Html): Html {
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
        ${links}
        <form method="post" action="/auth/logout">
          <button type="submit" class="btn btn-sm btn-outline border-base-content">Sign out</button>
        </form>
      </div>
    </nav>`;
}

/** For a page that people who are not signed in see too. The script shows it to them, not the menu. */
export function signInLink(): Html {
  return html`<a
    class="btn btn-ghost btn-sm ml-auto"
    href="/auth/login"
    data-app-menu="sign-in"
    hidden
    >Sign in</a
  >`;
}
