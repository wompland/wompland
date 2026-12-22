import { html } from 'hono/html';
import manifest from '../../package.json' with { type: 'json' };
import type { User } from '../core/account.ts';

export type Html = ReturnType<typeof html>;

/**
 * A file vite builds into /assets, under a URL that changes with each release, so
 * browsers fetch the new one instead of keeping the copy from before a deploy.
 */
function assetUrl(file: string): string {
  return `/assets/${file}?v=${manifest.version}`;
}

export interface LayoutProps {
  title: string;
  /** The signed-in user, who gets the account menu. */
  user?: User | undefined;
  /** The page's one script, if it has one. Every page works without it but passkeys. */
  script?: 'passkeys' | 'username-check' | undefined;
}

export function layout(props: LayoutProps, body: Html): Html {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${props.title} · AuthWomp</title>
        <link rel="icon" href="/favicon.ico" sizes="32x32" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/site.webmanifest" />
        <link rel="stylesheet" href="${assetUrl('styles.css')}" />
        ${
          props.script === undefined
            ? ''
            : html`<script type="module" src="${assetUrl(`${props.script}.js`)}"></script>`
        }
      </head>
      <body class="bg-base-200 text-body min-h-screen">
        ${header(props.user)}
        <main class="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-10">${body}</main>
      </body>
    </html>`;
}

function header(user: User | undefined): Html {
  return html`<header class="border-base-300 bg-base-100 border-b-2">
    <div class="mx-auto flex max-w-2xl items-center justify-between gap-4 px-4 py-3">
      <a href="${user === undefined ? '/login' : '/account'}" aria-label="AuthWomp">
        <img class="logo-light h-8" src="/horizontal.svg" alt="AuthWomp" />
        <img class="logo-dark h-8" src="/horizontal-reverse.svg" alt="AuthWomp" />
      </a>
      ${user === undefined ? '' : accountMenu(user)}
    </div>
  </header>`;
}

function accountMenu(user: User): Html {
  return html`<nav class="flex items-center gap-1 text-small">
    <a class="btn btn-ghost btn-sm" href="/account">Account</a>
    ${user.isAdmin ? html`<a class="btn btn-ghost btn-sm" href="/admin">Admin</a>` : ''}
    <form method="post" action="/logout">
      <button class="btn btn-ghost btn-sm" type="submit">Sign out</button>
    </form>
  </nav>`;
}

/** A page that says one thing, such as an error, with an optional way onward. */
export function messagePage(
  props: LayoutProps & { message: string; next?: { href: string; label: string } },
): Html {
  return layout(
    props,
    html`<section class="card bg-base-100 border-base-300 border-2">
      <div class="card-body gap-4">
        <h1 class="text-h2 font-bold">${props.title}</h1>
        <p>${props.message}</p>
        ${
          props.next === undefined
            ? ''
            : html`<div class="card-actions">
                <a class="btn btn-primary" href="${props.next.href}">${props.next.label}</a>
              </div>`
        }
      </div>
    </section>`,
  );
}

/** A moment as the admin pages show it, such as 2026-01-02 00:00 UTC. */
export function minute(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}
