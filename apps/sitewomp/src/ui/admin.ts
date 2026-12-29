import { html } from 'hono/html';

import type { Collection, Media } from '../site-config.ts';
import type { Site, SiteName } from '../site.ts';
import { icon, type IconName } from './icons.ts';
import { adminLayout, type AdminPage, type Html } from './layout.ts';
import { seconds } from './moments.ts';

/** What every page of the admin of a site shows around its own part. */
export interface ShownSite {
  site: Site;
  /** Where visitors see the site. */
  address: string;
  /** Whether a build or an update is still to come. */
  isBusy: boolean;
  /** Undefined for a site whose config has to be repaired first. */
  collections: Record<string, Collection>;
  /** Undefined for a site that does not say where its pictures are. */
  media: Media | undefined;
  /** How many webmentions wait for the person. Undefined for a site that cannot show any. */
  webmentions: number | undefined;
}

export const sitePath = (name: SiteName) => `/sites/${name}`;
export const hostingPath = (name: SiteName) => `/sites/${name}/hosting`;
export const mediaPath = (name: SiteName) => `/sites/${name}/media`;
export const webmentionsPath = (name: SiteName) => `/sites/${name}/webmentions`;
export const settingsPath = (name: SiteName) => `/sites/${name}/settings`;
export const collectionPath = (site: SiteName, collection: string) =>
  `/sites/${site}/collections/${collection}`;

/** Such as `Family stories` for `family-stories`. */
export function labelOf(name: string): string {
  return (name.charAt(0).toUpperCase() + name.slice(1)).replace(/[-_]+/g, ' ');
}

export const collectionLabel = (name: string, { label }: Collection) => label ?? labelOf(name);

/** Such as `Post` for `posts`, on the button that makes one. */
export function newLabel({ type }: Collection): string {
  return { posts: 'New post', pages: 'New page', wiki: 'New wiki page', custom: 'New entry' }[type];
}

type Place = 'desk' | 'media' | 'webmentions' | 'settings' | 'hosting' | { collection: string };

export interface SitePage extends Omit<AdminPage, 'sidebar'> {
  shown: ShownSite;
  place: Place;
}

export function siteLayout({ shown, place, scripts = [], ...page }: SitePage, body: Html): Html {
  return adminLayout(
    { ...page, scripts: ['cms.js', ...scripts], sidebar: sidebar(shown, place) },
    body,
  );
}

function sidebar(shown: ShownSite, place: Place): Html {
  const { site, address, collections, media, webmentions } = shown;
  const link = (path: string, name: IconName, label: Html | string, isHere: boolean) =>
    html`<li>
      <a
        class="${isHere ? 'bg-base-300 font-bold' : ''} gap-3 py-2"
        href="${path}"
        ${isHere ? html`aria-current="page"` : ''}
        >${icon(name)} ${label}</a
      >
    </li>`;
  const entries = Object.entries(collections).map(([name, collection]) => {
    const isHere = typeof place === 'object' && place.collection === name;
    const path = collectionPath(site.name, name);
    return link(path, collection.type, collectionLabel(name, collection), isHere);
  });
  return html`<nav
    aria-label="${site.name}"
    class="border-base-content bg-base-200 flex min-h-full w-64 flex-col gap-4 border-r-2 py-4"
  >
    <div class="px-5">
      <p class="text-h3 font-bold tracking-tight break-words">${site.name}</p>
      ${
        site.liveRelease &&
        html`<a class="link text-small mt-1 inline-flex items-center gap-2" href="${address}"
          >View site ${icon('visit', 'h-4 w-4')}</a
        >`
      }
      <div class="mt-3">${liveStatus(shown)}</div>
    </div>
    <ul class="menu text-small w-full">
      ${entries.length === 0 ? '' : link(sitePath(site.name), 'desk', 'Desk', place === 'desk')}
      ${entries} ${media ? link(mediaPath(site.name), 'media', 'Media', place === 'media') : ''}
      ${
        webmentions === undefined
          ? ''
          : link(
              webmentionsPath(site.name),
              'reply',
              webmentionsLabel(webmentions),
              place === 'webmentions',
            )
      }
    </ul>
    <ul class="menu text-small border-base-content mt-auto w-full border-t-2 pt-3">
      ${link(settingsPath(site.name), 'settings', 'Settings', place === 'settings')}
      ${link(hostingPath(site.name), 'hosting', 'Hosting', place === 'hosting')}
      <li><a class="gap-3 py-2" href="/">${icon('back')} All sites</a></li>
    </ul>
  </nav>`;
}

const webmentionsLabel = (waiting: number) =>
  waiting === 0
    ? 'Webmentions'
    : html`Webmentions
        <span class="badge badge-sm badge-accent tabular-nums"
          >${waiting}<span class="sr-only"> waiting</span></span
        >`;

export interface LiveStatus {
  state: 'busy' | 'failed' | 'none' | 'live';
  text: string;
}

export function statusOf({ site, isBusy }: Pick<ShownSite, 'site' | 'isBusy'>): LiveStatus {
  if (isBusy) return { state: 'busy', text: 'Going live…' };
  if (site.failure !== undefined) return { state: 'failed', text: 'The build failed' };
  if (site.tookMs === undefined) return { state: 'none', text: 'Not live yet' };
  return { state: 'live', text: `Live in ${seconds(site.tookMs)}` };
}

/** Whether visitors see the last save. The script src/client/live-status.ts keeps it current. */
export function liveStatus({ site, isBusy }: ShownSite): Html {
  const path = `/sites/${site.name}/status`;
  const { state, text } = statusOf({ site, isBusy });
  return html`<p
    class="text-label flex items-center gap-2 font-semibold"
    role="status"
    data-live-status="${path}"
    data-state="${state}"
  >
    <span class="status-mark" aria-hidden="true"></span>
    <a class="hover:underline" href="${hostingPath(site.name)}">${text}</a>
  </p>`;
}

export function heading(title: string, action: Html | string = ''): Html {
  return html`<div class="mb-6 flex flex-wrap items-center justify-between gap-4">
    <h1 class="text-h2 md:text-h1 font-bold tracking-tight">${title}</h1>
    ${action}
  </div>`;
}
