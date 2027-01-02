import type { OidcClient } from '@wompland/oidc-client';
import type { MiddlewareHandler } from 'hono';
import { html } from 'hono/html';
import { assetUrl } from './asset-url.ts';

/**
 * Answers `/` for anyone who is not signed in with a page that says what TubeWomp
 * is. Site owners land here from the link in TubeWomp's user agent. Everyone else
 * goes on to the admin.
 */
export function homepage(
  signIn: Pick<OidcClient, 'signedIn'>,
  userAgent: string,
): MiddlewareHandler {
  return async (c, next) => {
    if (await signIn.signedIn(c)) return next();
    return c.html(homePage(userAgent));
  };
}

function homePage(userAgent: string) {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>TubeWomp</title>
        <link rel="icon" href="/favicon.ico" sizes="32x32" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/site.webmanifest" />
        <link rel="stylesheet" href="${assetUrl('index.css')}" />
      </head>
      <body class="bg-base-100 text-body text-base-content min-h-screen">
        <header
          class="border-base-content flex flex-wrap items-center gap-x-8 border-b-2 px-4 py-2"
        >
          <a href="/" class="-ml-2 p-2 sm:ml-0">
            <img class="logo-light h-8 w-auto" src="/horizontal.svg" alt="TubeWomp" />
            <img class="logo-dark h-8 w-auto" src="/horizontal-reverse.svg" alt="TubeWomp" />
          </a>
        </header>
        <main class="mx-auto w-full max-w-3xl p-4 wrap-anywhere md:p-6">
          <h1 class="text-h2 md:text-h1 mb-4 font-bold tracking-tight">
            TubeWomp turns web pages into feeds
          </h1>
          <p class="mb-8">
            You build a pipe from blocks that fetch pages, pick out links and shape them into RSS,
            Atom or OPML, and TubeWomp runs it on a schedule.
          </p>
          <p class="mb-12 flex flex-wrap items-center gap-6">
            <a class="btn btn-primary" href="/auth/login?return_to=%2F">Sign in</a>
            <a class="link link-primary" href="https://wompland.com">wompland.com</a>
          </p>
          <section class="border-base-content flex flex-col gap-4 border-2 p-6">
            <h2 class="text-h3 font-bold">Seeing TubeWomp in your logs?</h2>
            <p>
              TubeWomp fetches the pages that people point their pipes at. It identifies itself as
              <code class="font-mono">${userAgent}</code>.
            </p>
            <p>
              It obeys robots.txt under the <code class="font-mono">TubeWomp</code> token and waits
              out <code class="font-mono">Crawl-delay</code>. To keep it off your site, add:
            </p>
            <pre
              class="border-base-content bg-base-200 text-small overflow-x-auto border-2 p-4 font-mono"
            >
User-agent: TubeWomp
Disallow: /</pre>
            <p>
              Questions or problems:
              <a class="link link-primary" href="https://andrewshell.org/contact/"
                >andrewshell.org/contact</a
              >
            </p>
          </section>
        </main>
      </body>
    </html>`;
}
