import { appMenu, column, pageShell, type Html } from '@wompland/pages';
import { html } from 'hono/html';

import manifest from '../../package.json' with { type: 'json' };

export type { Html } from '@wompland/pages';

const { assetUrl, page, script } = pageShell({ name: 'OpmlWomp', version: manifest.version });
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

/** Every other page, whose header holds the app menu. */
export function pageLayout({ title, head }: LayoutProps, body: Html): Html {
  return page(
    { title, head: html`${head}${script('app-menu.js')}`, header: appMenu() },
    column(body),
  );
}
