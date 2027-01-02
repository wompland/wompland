import { html } from 'hono/html';

import type { Html } from './html.ts';

export interface Womp {
  /** As people read it, such as `OpmlWomp`. */
  name: string;
  /** The womp's release. */
  version: string;
}

export interface PageProps {
  title: string;
  /** Anything else the page loads. */
  head?: Html | undefined;
  /** In the header, after the logo. */
  header?: Html | undefined;
  /** In the header, before the logo. */
  start?: Html | undefined;
  /** The first thing on the page that the Tab key reaches. */
  skipLink?: Html | undefined;
  /** More attributes for the `html` element. */
  rootAttributes?: Html | undefined;
  /** Where the logo leads. The homepage, unless the womp has another place to start. */
  home?: string | undefined;
}

export interface PageShell {
  assetUrl: (file: string) => string;
  script: (file: string) => Html;
  page: (props: PageProps, body: Html) => Html;
}

/** The parts of a page that are the same on every page of `womp`. */
export function pageShell(womp: Womp): PageShell {
  /**
   * A file vite builds into /assets, under a URL that changes with each release, so
   * browsers fetch the new one instead of keeping the copy from before a deploy.
   */
  const assetUrl = (file: string): string => `/assets/${file}?v=${womp.version}`;

  const script = (file: string): Html =>
    html`<script type="module" src="${assetUrl(file)}"></script>`;

  const page = (props: PageProps, body: Html): Html =>
    html`<!doctype html>
      <html lang="en" ${props.rootAttributes}>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>${props.title} · ${womp.name}</title>
          <link rel="icon" href="/favicon.ico" sizes="32x32" />
          <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
          <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
          <link rel="manifest" href="/site.webmanifest" />
          <link rel="stylesheet" href="${assetUrl('styles.css')}" />
          ${props.head}
        </head>
        <body class="bg-base-100 text-body text-base-content min-h-screen">
          ${props.skipLink} ${pageHeader(womp.name, props)} ${body}
        </body>
      </html>`;

  return { assetUrl, script, page };
}

/** What `start` holds belongs to the logo, so the two are close together. */
function pageHeader(name: string, { start, home = '/', header }: PageProps): Html {
  return html`<header
    class="border-base-content flex flex-wrap items-center ${
      start === undefined ? 'gap-x-8' : 'gap-x-2'
    } border-b-2 px-4 py-2"
  >
    ${start}
    <a href="${home}" class="-ml-2 p-2 sm:ml-0">
      <img class="logo-light h-8 w-auto" src="/horizontal.svg" alt="${name}" />
      <img class="logo-dark h-8 w-auto" src="/horizontal-reverse.svg" alt="${name}" />
    </a>
    ${header}
  </header>`;
}

/** The body of most pages: one column, at a width that is easy to read. */
export function column(body: Html): Html {
  return html`<main class="mx-auto w-full max-w-3xl p-4 wrap-anywhere md:p-6">${body}</main>`;
}
