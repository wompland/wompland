import { appMenu, column, pageShell, type Html } from '@wompland/pages';
import { html } from 'hono/html';

import manifest from '../../package.json' with { type: 'json' };
import type { Shelf } from '../pin.ts';

export type { Html } from '@wompland/pages';

const { assetUrl, page, script } = pageShell({ name: 'PinWomp', version: manifest.version });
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

/** The parts of PinWomp that every page leads to. */
export type Section = Shelf | 'tags' | 'tools';

const SECTIONS: Record<Section, string> = {
  pins: 'Pins',
  tags: 'Tags',
  private: 'Private',
  tools: 'Tools',
};

export interface PageProps extends LayoutProps {
  /** Where the page belongs. */
  section?: Section;
  /** What the person just did. It is also in the title, which screen readers say first. */
  notice?: string | undefined;
}

/** Every other page, whose header leads to each part and holds the app menu. */
export function pageLayout({ title, head, section, notice }: PageProps, body: Html): Html {
  return page(
    {
      title: notice === undefined ? title : `${notice} ${title}`,
      head: html`${head}${script('app-menu.js')}`,
      header: html`${navigation(section)}${appMenu()}`,
    },
    column(html`${notice === undefined ? '' : noticeLine(notice)}${body}`),
  );
}

const noticeLine = (notice: string): Html =>
  html`<div class="alert mb-6" role="status"><div>${notice}</div></div>`;

function navigation(current: Section | undefined): Html {
  const links = Object.entries(SECTIONS).map(
    ([section, name]) =>
      html`<li>
        <a
          class="link link-hover aria-[current]:font-bold aria-[current]:underline"
          href="/${section}"
          ${section === current ? html`aria-current="page"` : ''}
          >${name}</a
        >
      </li>`,
  );
  const shelf = current === 'private' ? 'private' : 'pins';
  return html`<nav
    class="order-last flex basis-full flex-wrap items-center gap-x-3 gap-y-2 sm:order-none sm:gap-x-6 sm:basis-auto"
    aria-label="PinWomp"
  >
    <ul class="text-small flex flex-wrap gap-x-3 sm:gap-x-6">
      ${links}
    </ul>
    <a class="btn btn-sm btn-primary" href="/${shelf}/new">Add pin</a>
  </nav>`;
}
