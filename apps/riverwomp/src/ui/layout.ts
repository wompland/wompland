import { appMenu, column, pageShell, signInLink, type Html } from '@wompland/pages';
import { html } from 'hono/html';

import manifest from '../../package.json' with { type: 'json' };

export type { Html } from '@wompland/pages';

const { assetUrl, page, script } = pageShell({ name: 'RiverWomp', version: manifest.version });
export { assetUrl };

export interface LayoutProps {
  title: string;
  /** Anything else the page loads. */
  head?: Html;
}

/** The homepage, which offers to sign in in its body and runs no script. */
export function homeLayout(props: LayoutProps, body: Html): Html {
  return page(props, column(body));
}

/**
 * Every other page. Its header is the same for everyone, so public pages can be shared,
 * and holds both the app menu and a way to sign in. The app menu's script shows the one
 * that fits.
 */
export function pageLayout({ title, head }: LayoutProps, body: Html): Html {
  return page(
    {
      title,
      head: html`${head}${script('app-menu.js')}`,
      header: html`${appMenu()} ${signInLink()}`,
    },
    column(body),
  );
}
