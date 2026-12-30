import type { OidcClient } from '@wompland/oidc-client';
import type { MiddlewareHandler } from 'hono';
import { html } from 'hono/html';
import type { SecureHeadersVariables } from 'hono/secure-headers';

/**
 * Answers `/` for anyone who is not signed in with a page that says what TubeWomp
 * is. Site owners land here from the link in TubeWomp's user agent. Everyone else
 * goes on to the admin.
 */
export function homepage(
  signIn: Pick<OidcClient, 'signedIn'>,
  userAgent: string,
): MiddlewareHandler<{ Variables: SecureHeadersVariables }> {
  return async (c, next) => {
    if (await signIn.signedIn(c)) return next();
    return c.html(homePage(userAgent, c.get('secureHeadersNonce')));
  };
}

/** The brand colors of TubeWomp's light and dark themes, from src/admin/daisyui-theme.css. */
const STYLE = `
  :root {
    color-scheme: light dark;
    --base: #ffffff;
    --panel: #f3f2ee;
    --content: #141414;
    --muted: #57554f;
    --primary: #007973;
    --primary-content: #ffffff;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --base: #1d1e20;
      --panel: #25272a;
      --content: #eeece6;
      --muted: #a9a69e;
      --primary: #1e9f97;
      --primary-content: #141414;
    }
  }
  body {
    margin: 0;
    background: var(--base);
    color: var(--content);
    font: 1.125rem/1.6 Archivo, system-ui, sans-serif;
  }
  header, main { max-width: 40rem; margin: 0 auto; padding: 1rem; }
  header { display: flex; align-items: center; gap: 0.75rem; border-bottom: 2px solid var(--content); max-width: none; }
  header img { width: 2rem; height: 2rem; }
  header span { font-weight: 700; font-size: 1.375rem; }
  h1 { font-size: 2.5rem; line-height: 1.1; margin: 2rem 0 1rem; }
  h2 { font-size: 1.375rem; line-height: 1.1; margin: 0 0 1rem; }
  a { color: var(--primary); }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 1.5rem; margin: 2rem 0 3rem; }
  .button {
    display: inline-block;
    padding: 0.75rem 1.5rem;
    background: var(--primary);
    color: var(--primary-content);
    font-weight: 600;
    text-decoration: none;
  }
  section { border: 2px solid var(--content); padding: 1.5rem; margin-bottom: 2rem; }
  code, pre { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 0.9375rem; }
  code { overflow-wrap: anywhere; }
  pre { background: var(--panel); padding: 1rem; overflow-x: auto; }
`;

function homePage(userAgent: string, styleNonce: string | undefined) {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>TubeWomp</title>
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <style nonce="${styleNonce}">
          ${STYLE}
        </style>
      </head>
      <body>
        <header>
          <img src="/favicon.svg" alt="" />
          <span>TubeWomp</span>
        </header>
        <main>
          <h1>TubeWomp turns web pages into feeds</h1>
          <p>
            You build a pipe from blocks that fetch pages, pick out links and shape them into RSS,
            Atom or OPML, and TubeWomp runs it on a schedule.
          </p>
          <p class="actions">
            <a class="button" href="/auth/login?return_to=%2F">Sign in</a>
            <a href="https://wompland.com">wompland.com</a>
          </p>
          <section>
            <h2>Seeing TubeWomp in your logs?</h2>
            <p>
              TubeWomp fetches the pages that people point their pipes at. It identifies itself as
              <code>${userAgent}</code>.
            </p>
            <p>
              It obeys robots.txt under the <code>TubeWomp</code> token and waits out
              <code>Crawl-delay</code>. To keep it off your site, add:
            </p>
            <pre>
User-agent: TubeWomp
Disallow: /</pre>
            <p>
              Questions or problems:
              <a href="https://andrewshell.org/contact/">andrewshell.org/contact</a>
            </p>
          </section>
        </main>
      </body>
    </html>`;
}
