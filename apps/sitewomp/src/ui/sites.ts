import { html } from 'hono/html';

import type { Site } from '../site.ts';
import { heading } from './admin.ts';
import { pageLayout, type Html } from './layout.ts';
import { seconds } from './moments.ts';
import { waiting } from './waiting.ts';

export interface ShownSite {
  site: Site;
  address: string;
  /** Whether a build or an update is still to come. */
  isBusy: boolean;
}

export function sitesPage(sites: ShownSite[]): Html {
  const isWaiting = sites.some(({ isBusy }) => isBusy);
  const list = html`<ul class="border-base-content border-t-2">
    ${sites.map(siteRow)}
  </ul>`;
  return pageLayout(
    'Your sites',
    html`${heading('Your sites', html`<a class="btn btn-primary" href="/new">Add a site</a>`)}
    ${sites.length === 0 ? html`<p>You have no sites yet.</p>` : list}`,
    { isWaiting },
  );
}

function siteRow({ site, address, isBusy }: ShownSite): Html {
  return html`<li class="border-base-content border-b-2 py-4">
    <a class="link link-primary text-h3 font-bold" href="/sites/${site.name}">${site.name}</a>
    <div class="text-small mt-1 text-(--muted)">
      ${isBusy ? waiting('Working…') : stateOf(site)}
    </div>
    ${site.liveRelease && html`<a class="link text-small" href="${address}">${address}</a>`}
  </li>`;
}

function stateOf(site: Site): string {
  if (site.failure !== undefined) return 'The last build failed.';
  if (site.syncProblem !== undefined) return 'It differs from its repository.';
  if (site.tookMs === undefined) return 'It has no files yet.';
  return `The last save took ${seconds(site.tookMs)} to go live.`;
}
