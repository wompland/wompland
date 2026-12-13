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
