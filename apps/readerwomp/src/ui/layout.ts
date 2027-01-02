import { appMenu, column, pageShell, type Html } from '@wompland/pages';
import { html } from 'hono/html';

import manifest from '../../package.json' with { type: 'json' };

export type { Html } from '@wompland/pages';

const { assetUrl, page, script } = pageShell({ name: 'ReaderWomp', version: manifest.version });
export { assetUrl };

/** The homepage, which offers to sign in in its body and runs no script. */
export function homeLayout(title: string, body: Html): Html {
  return page({ title }, column(body));
}

/** Every other page but the reader, whose header holds the app menu. */
export function pageLayout(title: string, body: Html, ownScript?: Html): Html {
  const head = html`${script('app-menu.js')}${ownScript}`;
  return page({ title, head, header: menu() }, column(body));
}

/** The reader takes the whole width, and brings its own `main`. */
export function readerLayout({ title, timeZone }: ReaderLayoutProps, body: Html): Html {
  // The script puts the sidebar as the person left it, so it goes before the page is first shown.
  const readerScript = html`<script
    type="module"
    src="${assetUrl('reader.js')}"
    blocking="render"
  ></script>`;
  return page(
    {
      title,
      head: html`${script('app-menu.js')}${readerScript}`,
      header: menu(),
      skipLink: html`<a class="skip-link btn btn-primary" href="#posts">Skip to the posts</a>`,
      rootAttributes: html`data-time-zone="${timeZone}"`,
    },
    body,
  );
}

export interface ReaderLayoutProps {
  title: string;
  /** The one that days and times on the page are in. */
  timeZone: string;
}

function menu(): Html {
  return appMenu(html`<a class="link" href="/settings">Settings</a>`);
}
