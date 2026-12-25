import { html } from 'hono/html';

import type { Entry } from '../collections.ts';
import type { EntryContent } from '../entry-text.ts';
import {
  collectionPath,
  entryPath,
  labelOf,
  lastSave,
  wayBack,
  type ShownCollection,
} from './collection.ts';
import type { Site } from '../site.ts';
import { pageHeading } from './heading.ts';
import { pageLayout, type Html } from './layout.ts';
import { notice } from './notice.ts';

/** Why what the person typed was not saved. */
export interface NotSaved {
  problem: string;
  /** What is there now, when someone else saved in the meantime. */
  replaces?: Entry;
}

export function newEntryPage(shown: ShownCollection, typed: EntryContent, problem?: string): Html {
  const path = `${collectionPath(shown.site.name, shown.name)}/new`;
  return entryLayout(
    shown,
    'New entry',
    html`${problem === undefined ? '' : notice(problem)} ${form(path, typed)}`,
  );
}

export function entryPage(
  shown: ShownCollection,
  name: string,
  entry: Entry,
  notSaved?: NotSaved,
): Html {
  const [title] = Object.values(entry.fields);
  const path = entryPath(shown, name);
  return entryLayout(
    shown,
    title || name,
    html`${notSaved === undefined ? lastSave(shown) : whyNotSaved(notSaved)}
    ${form(path, entry, versionField(entry))} ${deletion(path, entry)}`,
  );
}

/** For a save to a collection that the config does not name any more. */
export function notSavedPage(site: Site, texts: string[]): Html {
  return pageLayout(
    'Not saved',
    html`${wayBack(`/sites/${site.name}`, site.name)} ${pageHeading('Not saved')}
    ${notice(
      'The wompland.json of the site changed, and this collection is not in it, or it has a mistake. Copy your text before you leave this page.',
    )}
    ${texts.map(
      (text) => html`<pre class="mb-6 font-sans whitespace-pre-wrap select-all">${text}</pre>`,
    )}`,
  );
}

function entryLayout(shown: ShownCollection, title: string, body: Html): Html {
  const back = wayBack(collectionPath(shown.site.name, shown.name), labelOf(shown.name));
  return pageLayout(title, html`${back} ${pageHeading(title)} ${body}`);
}

function whyNotSaved({ problem, replaces }: NotSaved): Html {
  if (replaces === undefined) return notice(problem);
  return notice(
    html`<p class="font-semibold">
        This changed after you opened it, so your text is not saved yet.
      </p>
      <p>Your text is below. Save it again to replace the other version.</p>
      <details class="mt-3">
        <summary class="cursor-pointer">Show the other version</summary>
        ${Object.values(replaces.fields).map((value) => html`<p class="mt-3 font-bold">${value}</p>`)}
        <pre class="mt-3 max-h-96 overflow-auto font-sans whitespace-pre-wrap">
${replaces.body}</pre>
      </details>`,
  );
}

function form(path: string, { fields, body }: EntryContent, version: Html | string = ''): Html {
  return html`<form method="post" action="${path}">
    ${version} ${Object.entries(fields).map(([name, value]) => lineField(name, value))}
    <div class="mb-3 flex flex-col gap-1">
      <label class="caps-label" for="body">Text</label>
      <textarea
        class="textarea text-body field-sizing-content min-h-80 w-full"
        id="body"
        name="body"
        aria-describedby="body-hint"
      >
${body}</textarea>
      <p id="body-hint" class="text-small text-(--muted)">
        An empty line starts a new paragraph. You can use Markdown.
      </p>
    </div>
    <div class="bg-base-100 border-base-content sticky bottom-0 border-t-2 py-3">
      <button class="btn btn-primary" type="submit">Save and publish</button>
    </div>
  </form>`;
}

function lineField(name: string, value: string): Html {
  const id = `field-${name}`;
  return html`<div class="mb-5 flex flex-col gap-1">
    <label class="caps-label" for="${id}">${labelOf(name)}</label>
    <input class="input text-body w-full" id="${id}" name="${id}" value="${value}" />
  </div>`;
}

const versionField = ({ version }: Entry) =>
  html`<input type="hidden" name="version" value="${version}" />`;

function deletion(path: string, entry: Entry): Html {
  return html`<details class="mt-10">
    <summary class="text-small cursor-pointer text-(--muted)">Delete this entry</summary>
    <form class="mt-3" method="post" action="${path}/delete">
      ${versionField(entry)}
      <p class="text-small mb-3">Its page goes away. The repository keeps what was live.</p>
      <button class="btn btn-sm btn-outline border-base-content" type="submit">Delete entry</button>
    </form>
  </details>`;
}
