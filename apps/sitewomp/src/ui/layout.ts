import { appMenu, column, pageShell, type Html } from '@wompland/pages';
import { html } from 'hono/html';

import manifest from '../../package.json' with { type: 'json' };
import { icon } from './icons.ts';

export type { Html } from '@wompland/pages';

const { assetUrl, page, script } = pageShell({ name: 'SiteWomp', version: manifest.version });
export { assetUrl };

/** The homepage, which offers to sign in in its body and runs no script. */
export function homeLayout(title: string, body: Html): Html {
  return page({ title }, column(body));
}

/** Every other page, whose header holds the app menu. `isWaiting` shows it again when that ends. */
export function pageLayout(title: string, body: Html, { isWaiting = false } = {}): Html {
  const head = html`${script('app-menu.js')}${isWaiting ? script('waiting.js') : ''}`;
  return page({ title, head, header: appMenu() }, column(body));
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
export function adminLayout(props: AdminPage, body: Html): Html {
  const { title, scripts = [], nonce, sidebar } = props;
  const head = html`${['app-menu.js', ...scripts].map(script)}${
    nonce === undefined ? '' : html`<meta name="style-nonce" content="${nonce}" />`
  }`;
  const menuButton = html`<label
    for="site-menu"
    class="btn btn-square btn-ghost btn-sm -ml-2 sm:ml-0 lg:hidden"
    aria-label="Open the menu of the site"
    >${icon('menu')}</label
  >`;
  return page(
    { title, head, header: appMenu(), start: menuButton },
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
