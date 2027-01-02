import { html } from 'hono/html';

import manifest from '../../package.json' with { type: 'json' };
import type { Shelf } from '../pin.ts';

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
  const script = html`<script type="module" src="${assetUrl('app-menu.js')}"></script>`;
  return layout(
    {
      title: notice === undefined ? title : `${notice} ${title}`,
      head: html`${head ?? ''}${script}`,
    },
    html`${navigation(section)}${appMenu()}`,
    html`${notice === undefined ? '' : noticeLine(notice)}${body}`,
  );
}

const noticeLine = (notice: string): Html =>
  html`<p class="border-base-content bg-base-200 text-small mb-6 border-2 px-4 py-2" role="status">
    ${notice}
  </p>`;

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
    <a class="btn btn-sm btn-primary text-small" href="/${shelf}/new">Add pin</a>
  </nav>`;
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
          <button type="submit" class="btn btn-sm btn-outline text-small border-base-content">
            Sign out
          </button>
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
        <title>${title} · PinWomp</title>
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
            <img class="logo-light h-8 w-auto" src="/horizontal.svg" alt="PinWomp" />
            <img class="logo-dark h-8 w-auto" src="/horizontal-reverse.svg" alt="PinWomp" />
          </a>
          ${account}
        </header>
        <main class="mx-auto w-full max-w-3xl p-4 wrap-anywhere md:p-6">${body}</main>
      </body>
    </html>`;
}
