import { html } from 'hono/html';

import {
  fieldsOf,
  titleFieldOf,
  type Group,
  type PlacedField,
} from '../content/collection-fields.ts';
import type { Entry } from '../content/collections.ts';
import type { EntryContent } from '../content/entry-text.ts';
import { toForm } from '../content/fields.ts';
import {
  citeIn,
  kindOf,
  photosIn,
  POST_KINDS,
  RSVP_ANSWERS,
  textOf,
  type Photo,
  type PostKind,
} from '../content/post-kinds.ts';
import type { Collection } from '../site-config.ts';
import type { Site } from '../site.ts';
import {
  collectionLabel,
  collectionPath,
  labelOf,
  mediaPath,
  newLabel,
  siteLayout,
  sitePath,
  type ShownSite,
} from './admin.ts';
import { entryPath } from './collection.ts';
import { disclosure } from './disclosure.ts';
import { statusBadge, type EntryStatus } from './entry-summary.ts';
import { fieldInput } from './field-input.ts';
import { pageHeading } from './heading.ts';
import { icon } from './icons.ts';
import { pageLayout, type Html } from './layout.ts';
import { notice } from './notice.ts';

/** Why what the person typed was not saved. */
export interface NotSaved {
  problem: string;
  /** What is there now, when someone else saved in the meantime. */
  replaces?: Entry | undefined;
}

export interface ShownEntry {
  name: string;
  collection: Collection;
  /** What is in the form. A person can have typed it, and it can be not saved. */
  content: EntryContent;
  /** The kind that the person chose, when the content does not say it yet. */
  kind?: PostKind | undefined;
  /** The address that a new entry gets, as the person typed it. */
  slug?: string | undefined;
  timeZone: string;
  /** Undefined for a new one. */
  saved?:
    | {
        name: string;
        version: string;
        data: EntryContent['data'];
        status: EntryStatus;
        address: string | undefined;
      }
    | undefined;
  /** Tags and such that other entries have. */
  known: Record<string, string[]>;
  editor: 'visual' | 'markdown';
  nonce: string;
  notSaved?: NotSaved | undefined;
}

const GROUP_LABELS: Record<Exclude<Group, 'main' | 'publish'>, string> = {
  tags: 'Tags and categories',
  address: 'Address',
  about: 'Summary and details',
  copies: 'Copies elsewhere',
};

export function entryPage(shown: ShownSite, entry: ShownEntry): Html {
  const { collection, content, saved, notSaved } = entry;
  const listPath = collectionPath(shown.site.name, entry.name);
  // From the desk, or after a problem, the text is only on this page.
  const isTyped = content.body !== '' || Object.keys(content.data).length > 0;
  const isUnsaved = notSaved !== undefined || (saved === undefined && isTyped);
  const action =
    saved === undefined ? `${listPath}/new` : entryPath(shown.site.name, entry.name, saved.name);
  const title =
    saved === undefined
      ? newLabel(collection)
      : textOf(content.data[titleFieldOf(collection)]) || saved.name;
  return siteLayout(
    {
      shown,
      place: { collection: entry.name },
      title,
      scripts: ['editor.js'],
      nonce: entry.nonce,
    },
    html`<h1 class="sr-only">${title}</h1>
      ${notSaved === undefined ? '' : whyNotSaved(notSaved)}
      <form
        method="post"
        action="${action}"
        class="grid gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_19rem] xl:grid-rows-[auto_1fr]"
        id="entry"
        data-entry
        ${isUnsaved ? 'data-unsaved' : ''}
        data-site="${sitePath(shown.site.name)}"
        data-address="${shown.address}"
        ${
          shown.media &&
          html`data-media="${mediaPath(shown.site.name)}"
          data-media-address="${shown.media.address}"`
        }
      >
        <div class="min-w-0 xl:row-span-2">
          <p class="mb-4 flex items-center gap-3">
            <a class="link text-small" href="${listPath}"
              >${collectionLabel(entry.name, collection)}</a
            >
            ${saved && statusBadge(saved.status)}
            ${
              saved?.address &&
              html`<a class="link text-small ml-auto" href="${saved.address}">View it</a>`
            }
          </p>
          ${
            saved &&
            html`<input type="hidden" name="version" value="${saved.version}" />
              <input type="hidden" name="seen" value="${JSON.stringify(saved.data)}" />`
          }
          ${collection.type === 'posts' ? postParts(shown, entry) : ''} ${mainFields(entry)}
          ${writing(entry)}
        </div>
        <div
          class="border-base-content bg-base-100 sticky bottom-0 z-10 order-last flex flex-wrap gap-3 border-2 p-4 xl:static xl:order-none"
        >
          ${saveButtons(entry)}
          <p class="text-label hidden w-full text-(--muted) xl:block">
            <kbd class="kbd kbd-sm text-label border-b-2">⌘S</kbd> or
            <kbd class="kbd kbd-sm text-label border-b-2">Ctrl+S</kbd> saves.
          </p>
        </div>
        ${details(entry)}
      </form>
      ${saved && deletion(entry, action, saved.version)} ${datalists(entry.known)}`,
  );
}

/** For a save to a collection that the config does not name any more. */
export function notSavedPage(site: Site, texts: string[]): Html {
  return pageLayout(
    'Not saved',
    html`<p class="mb-3">
        <a class="link text-small" href="${sitePath(site.name)}">${site.name}</a>
      </p>
      ${pageHeading('Not saved')}
      ${notice(
        'The files of the site cannot be read now, or its wompland.json changed and does not have this collection. Copy your text before you leave this page.',
      )}
      ${texts.map(
        (text) => html`<pre class="mb-6 font-sans whitespace-pre-wrap select-all">${text}</pre>`,
      )}`,
  );
}

function whyNotSaved({ problem, replaces }: NotSaved): Html {
  if (replaces === undefined) return notice(problem);
  return notice(
    html`<p class="font-semibold">
        This changed after you opened it, so your text is not saved yet.
      </p>
      <p>Your text is below. Save it again to replace the other version.</p>
      ${disclosure(
        { title: 'Show the other version', isQuiet: true, style: 'mt-3' },
        html`${['title', 'name'].map((name) => {
            const text = textOf(replaces.data[name]);
            return text === '' ? '' : html`<p class="mt-3 font-bold">${text}</p>`;
          })}
          <pre class="mt-3 max-h-96 overflow-auto font-sans whitespace-pre-wrap">
${replaces.body}</pre>`,
      )}`,
  );
}

/** The kind of a post, the page that it is about, and its pictures. styles.css shows what a kind needs. */
function postParts(shown: ShownSite, { content, kind = kindOf(content.data) }: ShownEntry): Html {
  const { data } = content;
  return html`<fieldset class="mb-6 min-w-0">
      <legend class="sr-only">Kind of post</legend>
      <div class="flex flex-wrap">
        ${POST_KINDS.map(
          ({ id, label, purpose }) =>
            html`<label class="kind-choice" title="${purpose}">
              <input
                class="sr-only"
                type="radio"
                name="kind"
                value="${id}"
                ${id === kind.id ? 'checked' : ''}
              />
              ${icon(id, 'h-4 w-4')} ${label}
            </label>`,
        )}
      </div>
    </fieldset>
    ${citedPage(data, kind)}
    <fieldset class="for-rsvp mb-6">
      <legend class="caps-label mb-2">Your answer</legend>
      <div class="flex flex-wrap gap-5">
        ${Object.entries(RSVP_ANSWERS).map(
          ([answer, label]) =>
            html`<label class="flex items-center gap-2">
              <input
                class="radio radio-sm"
                type="radio"
                name="rsvp"
                value="${answer}"
                ${answer === (textOf(data.rsvp).toLowerCase() || 'yes') ? 'checked' : ''}
              />
              ${label}
            </label>`,
        )}
      </div>
    </fieldset>
    ${photos(shown, photosIn(data.photo), kind)}`;
}

function citedPage(data: EntryContent['data'], kind: PostKind): Html {
  const cite = citeIn(kind.relation && data[kind.relation]);
  const line = (name: string, label: string, value: string) =>
    html`<label class="flex flex-col gap-1">
      <span class="caps-label">${label}</span>
      <input class="input w-full" type="text" name="cite-${name}" value="${value}" />
    </label>`;
  return html`<fieldset class="for-cite border-base-content mb-6 border-2 p-4" data-cite>
    <legend class="caps-label px-2">The page it is about</legend>
    <div class="flex flex-wrap items-end gap-3">
      <label class="flex min-w-56 flex-1 flex-col gap-1">
        <span class="caps-label">Address</span>
        <input
          class="input w-full"
          type="text"
          name="cite-url"
          value="${cite.url}"
          placeholder="https://"
          inputmode="url"
          autocomplete="off"
        />
      </label>
      <button class="btn btn-outline border-base-content" type="button" data-cite-read hidden>
        Read the page
      </button>
    </div>
    <p class="text-small mt-2 text-(--muted)" role="status" data-cite-status></p>
    ${disclosure(
      {
        title: html`What readers see about it <b class="ml-1" data-cite-name>${cite.name}</b>`,
        isQuiet: true,
        style: 'mt-2',
        marks: 'data-cite-details',
      },
      html`<div class="grid gap-4 sm:grid-cols-2">
        <div class="sm:col-span-2">${line('name', 'Title', cite.name)}</div>
        ${line('author', 'Who wrote it', cite.author)}
        ${line('author-url', 'Their page', cite.authorUrl)} ${line('site', 'Site', cite.site)}
        ${line('published', 'Published', cite.published)}
        <label class="flex flex-col gap-1 sm:col-span-2">
          <span class="caps-label">Excerpt</span>
          <textarea class="textarea field-sizing-content w-full" name="cite-text">
${cite.text}</textarea>
        </label>
      </div>`,
    )}
  </fieldset>`;
}

function photos({ media }: ShownSite, all: Photo[], kind: PostKind): Html {
  const rows = all.length === 0 ? [{ url: '', alt: '' }] : all;
  const isOpen = all.length > 0 || kind.id === 'photo';
  return disclosure(
    { title: 'Pictures', isOpen, style: 'mb-6', marks: 'data-photos' },
    html`<ul class="grid gap-4" data-rows>
        ${rows.map(photoRow)}
      </ul>
      <div class="mt-3 flex flex-wrap gap-3">
        ${
          media
            ? html`<button
                class="btn btn-sm btn-outline border-base-content"
                type="button"
                data-add-photos
                hidden
              >
                ${icon('photo', 'h-4 w-4')} Add pictures
              </button>`
            : ''
        }
      </div>`,
  );
}

const photoRow = ({ url, alt }: Photo) =>
  html`<li class="flex items-start gap-4" data-row>
    <img
      class="bg-base-200 h-24 w-24 shrink-0 object-cover"
      alt=""
      data-picture-of="photo-url"
      ${url === '' ? 'hidden' : ''}
    />
    <div class="grid min-w-0 flex-1 gap-2">
      <input
        class="input w-full"
        name="photo-url"
        value="${url}"
        aria-label="Address of the picture"
        placeholder="/uploads/… or https://"
      />
      <input
        class="input w-full"
        name="photo-alt"
        value="${alt}"
        aria-label="Alt text"
        placeholder="Alt text, for people who cannot see it"
      />
    </div>
    <button class="btn btn-ghost btn-sm" type="button" data-remove-row hidden>Remove</button>
  </li>`;

function mainFields({ collection, content, timeZone, known }: ShownEntry): Html {
  const titleField = titleFieldOf(collection);
  return html`${fieldsOf(collection)
    .filter(({ group }) => group === 'main')
    .map((field) => {
      if (field.name !== titleField) return shownField(field, content, timeZone, known);
      const value = toForm(field, content.data[field.name], timeZone);
      if (value === undefined) return unfit(field);
      const id = `field-${field.name}`;
      const label = field.label ?? labelOf(field.name);
      return html`<div class="for-title mb-6">
        <label class="sr-only" for="${id}">${label}</label>
        <textarea
          class="title-input text-h2 md:text-h1 field-sizing-content w-full resize-none font-bold tracking-tight"
          rows="1"
          id="${id}"
          name="${id}"
          placeholder="${label}"
          autocomplete="off"
          data-one-line
        >
${value}</textarea>
      </div>`;
    })}`;
}

function writing({ content, editor }: ShownEntry): Html {
  return html`<div class="mb-3" data-editor="${editor}">
    <label class="sr-only" for="body">Text</label>
    <textarea
      class="textarea text-body field-sizing-content min-h-80 w-full"
      id="body"
      name="body"
      aria-describedby="body-hint"
    >
${content.body}</textarea>
    <p id="body-hint" class="text-small mt-1 text-(--muted)">You can use Markdown.</p>
  </div>`;
}

function details(entry: ShownEntry): Html {
  const { collection, content, timeZone, known, saved, slug = '' } = entry;
  const fields = fieldsOf(collection);
  const inGroup = (group: Group) =>
    fields
      .filter((field) => field.group === group)
      .map((field) => shownField(field, content, timeZone, known));
  const isKnown = collection.type !== 'custom';
  const isUpdatable = isKnown && saved !== undefined && saved.status !== 'draft';
  const newAddress = html`<label class="mb-4 flex flex-col gap-1">
    <span class="caps-label">Name in the address</span>
    <input class="input w-full" name="slug" value="${slug}" placeholder="From its first words" />
  </label>`;
  return html`<aside class="min-w-0" aria-label="Details">
    ${inGroup('publish')}
    ${
      isUpdatable
        ? html`<label class="mb-6 flex items-start gap-3">
            <input
              class="checkbox checkbox-sm mt-1"
              type="checkbox"
              name="mark-updated"
              value="on"
            />
            <span>Tell readers that it was updated</span>
          </label>`
        : ''
    }
    <div class="join join-vertical w-full">
      ${(Object.keys(GROUP_LABELS) as (keyof typeof GROUP_LABELS)[]).map((group) => {
        const inputs = inGroup(group);
        const isAddress = group === 'address' && saved === undefined && isKnown;
        if (inputs.length === 0 && !isAddress) return '';
        return disclosure(
          { title: GROUP_LABELS[group], isOpen: group === 'tags', style: 'join-item' },
          html`${isAddress ? newAddress : ''} ${inputs}`,
        );
      })}
    </div>
  </aside>`;
}

/** The first one is what the Enter key does, so that never publishes a draft. */
function saveButtons({ collection, saved }: ShownEntry): Html {
  const button = (label: string, status: string, style: string) =>
    html`<button class="btn ${style}" type="submit" name="status" value="${status}">
      ${label}
    </button>`;
  const other = 'btn-outline border-base-content';
  if (collection.type === 'custom') return button('Save and publish', '', 'btn-primary');
  if (saved === undefined || saved.status === 'draft') {
    return html`${button('Save draft', 'draft', other)}
    ${button('Publish', 'published', 'btn-primary')}`;
  }
  return html`${button('Save', 'published', 'btn-primary')}
  ${button('Back to draft', 'draft', other)}`;
}

function shownField(
  field: PlacedField,
  { data }: EntryContent,
  timeZone: string,
  known: Record<string, string[]>,
): Html {
  const value = toForm(field, data[field.name], timeZone);
  if (value === undefined) return unfit(field);
  return fieldInput({ field, value, hasKnown: known[field.name] !== undefined });
}

/** For a value that the form would damage. It stays as it is. */
function unfit({ name, label }: PlacedField): Html {
  return html`<p class="text-small mb-5 text-(--muted)">
    <b>${label ?? labelOf(name)}</b> has something in the file that cannot be changed here. It stays
    as it is.
  </p>`;
}

function datalists(known: Record<string, string[]>): Html {
  return html`${Object.entries(known).map(
    ([name, values]) =>
      html`<datalist id="known-${name}">
        ${values.map((value) => html`<option value="${value}"></option>`)}
      </datalist>`,
  )}`;
}

function deletion({ collection }: ShownEntry, path: string, version: string): Html {
  const form = (label: string, hint: string) =>
    html`<form class="flex flex-wrap items-center gap-3" method="post" action="${path}/delete">
      <input type="hidden" name="version" value="${version}" />
      <button class="btn btn-sm btn-outline border-base-content" type="submit">${label}</button>
      <p class="text-small text-(--muted)">${hint}</p>
    </form>`;
  // Only what a person cannot take back here is worth a second click.
  if (collection.type !== 'custom') {
    return html`<div class="mt-10">
      ${form('Move to the trash', 'Its page goes away. You can restore it.')}
    </div>`;
  }
  return disclosure(
    { title: 'Delete this entry', isQuiet: true, style: 'mt-10 max-w-md' },
    form('Delete entry', 'Its page goes away. The repository keeps what was live.'),
  );
}
