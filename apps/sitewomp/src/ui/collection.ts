import { html } from 'hono/html';

import type { ListedEntry } from '../collections.ts';
import type { Site, SiteName } from '../site.ts';
import { pageHeading } from './heading.ts';
import { pageLayout, type Html } from './layout.ts';
import { seconds } from './moments.ts';
import { notice } from './notice.ts';
import { waiting } from './waiting.ts';

export interface ShownCollection {
  site: Site;
  /** From the config, such as `stories`. */
  name: string;
  /** Where visitors see the site. */
  address: string;
}

export const collectionPath = (site: SiteName, collection: string) =>
  `/sites/${site}/collections/${collection}`;

export const entryPath = ({ site, name }: ShownCollection, entry: string) =>
  `${collectionPath(site.name, name)}/entries/${encodeURIComponent(entry)}`;

/** Such as `Family stories` for `family-stories`. */
export function labelOf(name: string): string {
  return (name.charAt(0).toUpperCase() + name.slice(1)).replace(/[-_]+/g, ' ');
}

export function collectionPage(
  shown: ShownCollection,
  entries: ListedEntry[],
  problem?: string,
): Html {
  const { site, name } = shown;
  const list = html`<ul class="border-base-content border-t-2">
    ${entries.map(
      (entry) =>
        html`<li class="border-base-content border-b-2">
          <a class="link block py-3" href="${entryPath(shown, entry.name)}">${entry.title}</a>
        </li>`,
    )}
  </ul>`;
  return pageLayout(
    labelOf(name),
    html`${wayBack(`/sites/${site.name}`, site.name)} ${pageHeading(labelOf(name))}
      ${problem === undefined ? '' : notice(problem)} ${lastSave(shown)}
      <p class="mb-8">
        <a class="btn btn-primary" href="${collectionPath(site.name, name)}/new">New entry</a>
      </p>
      ${entries.length === 0 ? '' : list}`,
  );
}

/** Stands in for every page of the content of a site until the last save is live. */
export function publishingPage(site: Site): Html {
  return pageLayout(
    site.name,
    html`${wayBack(`/sites/${site.name}`, site.name)} ${pageHeading(site.name)}
    ${waiting('Putting the site live…')}`,
    { isWaiting: true },
  );
}

export function wayBack(path: string, label: string): Html {
  return html`<p class="mb-3"><a class="link" href="${path}">← ${label}</a></p>`;
}

export function lastSave({ site, address }: ShownCollection): Html {
  if (site.failure !== undefined) {
    return notice(
      html`The build failed, so visitors do not see the last save.
        <a class="link" href="/sites/${site.name}">See why</a>`,
    );
  }
  if (site.tookMs === undefined) return html``;
  return html`<p class="text-small mb-6 text-(--muted)">
    The last save took ${seconds(site.tookMs)} to go live at
    <a class="link" href="${address}">${address}</a>.
  </p>`;
}
