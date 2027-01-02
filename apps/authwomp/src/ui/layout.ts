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

/** The parts of AuthWomp that the header leads to. */
export type Section = 'account' | 'admin';

export interface LayoutProps {
  title: string;
  /** The signed-in user, who gets the links and the app menu in the header. */
  user?: User | undefined;
  /** Where the page belongs. */
  section?: Section;
  /** A script only this page has. Every page works without it but passkeys. */
  script?: 'passkeys' | 'username-check' | undefined;
}

export function layout({ title, user, section, script }: LayoutProps, body: Html): Html {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${title} · AuthWomp</title>
        <link rel="icon" href="/favicon.ico" sizes="32x32" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/site.webmanifest" />
        <link rel="stylesheet" href="${assetUrl('styles.css')}" />
        ${user === undefined ? '' : scriptTag('app-menu')}
        ${script === undefined ? '' : scriptTag(script)}
      </head>
      <body class="bg-base-100 text-body text-base-content min-h-screen">
        <header
          class="border-base-content flex flex-wrap items-center gap-x-8 border-b-2 px-4 py-2"
        >
          <a href="${user === undefined ? '/login' : '/account'}" class="-ml-2 p-2 sm:ml-0">
            <img class="logo-light h-8 w-auto" src="/horizontal.svg" alt="AuthWomp" />
            <img class="logo-dark h-8 w-auto" src="/horizontal-reverse.svg" alt="AuthWomp" />
          </a>
          ${user === undefined ? '' : html`${navigation(user, section)}${appMenu(user)}`}
        </header>
        <main class="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 wrap-anywhere md:p-6">
          ${body}
        </main>
      </body>
    </html>`;
}

const scriptTag = (name: string): Html =>
  html`<script type="module" src="${assetUrl(`${name}.js`)}"></script>`;

function navigation(user: User, current: Section | undefined): Html {
  const link = (section: Section, name: string) =>
    html`<li>
      <a
        class="link link-hover aria-[current]:font-bold aria-[current]:underline"
        href="/${section}"
        ${section === current ? html`aria-current="page"` : ''}
        >${name}</a
      >
    </li>`;
  return html`<nav class="order-last basis-full sm:order-none sm:basis-auto" aria-label="AuthWomp">
    <ul class="text-small flex flex-wrap gap-x-3 sm:gap-x-6">
      ${link('account', 'Account')} ${user.isAdmin ? link('admin', 'Admin') : ''}
    </ul>
  </nav>`;
}

/**
 * Every app the person may use, then who is signed in and a way out. The script
 * src/client/app-menu.ts fills in the apps. The browser closes it on Escape or a
 * click elsewhere.
 */
function appMenu(user: User): Html {
  const dots = [4, 12, 20].flatMap((y) =>
    [4, 12, 20].map((x) => html`<circle cx="${x}" cy="${y}" r="2" />`),
  );
  return html`<button
      type="button"
      class="btn btn-square btn-ghost btn-sm ml-auto"
      popovertarget="app-menu"
      aria-label="Apps and account"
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
        <span class="min-w-0 wrap-anywhere">${user.name}</span>
        <form class="shrink-0" method="post" action="/logout">
          <button type="submit" class="btn btn-sm btn-outline text-small">Sign out</button>
        </form>
      </div>
    </nav>`;
}

export interface PageLink {
  href: string;
  name: string;
}

export const TO_ADMIN: PageLink = { href: '/admin', name: 'Admin' };

/** The title of a page, under a link to the page it belongs to. */
export function pageHeading(title: string | Html, parent?: PageLink): Html {
  return html`<div class="flex flex-col items-start gap-2">
    ${
      parent === undefined
        ? ''
        : html`<a class="link text-small" href="${parent.href}">${parent.name}</a>`
    }
    <h1 class="text-h2 md:text-h1 font-bold tracking-tight">${title}</h1>
  </div>`;
}

export interface SectionProps {
  title: string;
  id?: string;
  /** What sits beside the title, such as a button that adds to the section. */
  aside?: Html;
}

export function pageSection({ title, id, aside }: SectionProps, body: Html): Html {
  return html`<section class="flex flex-col gap-4 pt-4" ${id === undefined ? '' : html`id="${id}"`}>
    <div
      class="border-base-content flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b-2 pb-2"
    >
      <h2 class="text-h3 font-bold">${title}</h2>
      ${aside ?? ''}
    </div>
    ${body}
  </section>`;
}

/** A page that says one thing, such as an error, with an optional way onward. */
export function messagePage(
  props: LayoutProps & { message: string; next?: { href: string; label: string } },
): Html {
  return layout(
    props,
    html`${pageHeading(props.title)}
      <p>${props.message}</p>
      ${
        props.next === undefined
          ? ''
          : html`<p>
              <a class="btn btn-primary" href="${props.next.href}">${props.next.label}</a>
            </p>`
      }`,
  );
}

/** A moment as the admin pages show it, such as 2026-01-02 00:00 UTC. */
export function minute(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}
