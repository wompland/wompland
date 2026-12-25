import { html } from 'hono/html';

import { FIELD_TYPES, type FieldType } from '../content/fields.ts';
import { textOf } from '../content/post-kinds.ts';
import {
  isEditable,
  linksIn,
  SETTING_GROUPS,
  settingAt,
  type Setting,
  type SettingLink,
  type SiteSettings,
} from '../content/site-settings.ts';
import type { Collection, SiteConfig } from '../site-config.ts';
import {
  collectionLabel,
  heading,
  labelOf,
  settingsPath,
  siteLayout,
  type ShownSite,
} from './admin.ts';
import { disclosure } from './disclosure.ts';
import type { Html } from './layout.ts';
import { notice } from './notice.ts';

const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  text: 'One line',
  'long-text': 'Long text',
  date: 'Date',
  'date-time': 'Date and time',
  switch: 'On or off',
  tags: 'Tags',
  lines: 'List of lines',
  picture: 'Picture',
  choice: 'Choice',
};

const COLLECTION_TYPES: Record<Collection['type'], { label: string; hint: string }> = {
  posts: { label: 'Posts', hint: 'Notes, articles, links, replies and photos of 11ty-mdweb.' },
  pages: { label: 'Pages', hint: 'Pages of 11ty-mdweb, each at an address of its own.' },
  wiki: { label: 'Wiki', hint: 'Pages of 11ty-mdweb that link to each other by name.' },
  custom: { label: 'Something else', hint: 'Any folder of Markdown files, with the fields below.' },
};

/** What a page of the settings needs besides its content. */
export interface SettingsPageProps {
  shown: ShownSite;
  /** The version of the file that the page shows. */
  version: string;
  problem?: string | undefined;
}

type Tab = 'site' | 'content';

function settingsLayout({ shown, problem }: SettingsPageProps, tab: Tab, body: Html): Html {
  const path = settingsPath(shown.site.name);
  const link = (to: Tab, label: string) =>
    html`<a
      class="tab ${to === tab ? 'tab-active font-bold' : ''}"
      href="${path}/${to}"
      ${to === tab ? html`aria-current="page"` : ''}
      >${label}</a
    >`;
  return siteLayout(
    { shown, place: 'settings', title: 'Settings' },
    html`${heading('Settings')}
      <nav class="tabs tabs-border mb-6" aria-label="Settings">
        ${link('site', 'Site')} ${link('content', 'Content and build')}
      </nav>
      ${problem === undefined ? '' : notice(problem)} ${body}`,
  );
}

const versionInput = (version: string) =>
  html`<input type="hidden" name="version" value="${version}" />`;

const saveBar = (label = 'Save') =>
  html`<div class="bg-base-100 border-base-content sticky bottom-0 z-10 border-t-2 py-3">
    <button class="btn btn-primary" type="submit">${label}</button>
  </div>`;

/** Undefined settings are those of a site that has none of this kind. */
export function siteSettingsPage(
  props: SettingsPageProps,
  settings: SiteSettings | undefined,
): Html {
  const path = settingsPath(props.shown.site.name);
  if (settings === undefined) {
    return settingsLayout(
      props,
      'site',
      html`<p class="max-w-prose">
        These are the settings of an 11ty-mdweb site. If this is one, name its file under
        <a class="link" href="${path}/content">Content and build</a>, such as
        <code class="font-mono">content/_data/site.json</code>.
      </p>`,
    );
  }
  return settingsLayout(
    props,
    'site',
    html`<div class="grid gap-x-10 gap-y-6 xl:grid-cols-[minmax(0,1fr)_13rem]">
      <nav class="xl:order-last" aria-label="On this page">
        <ul
          class="menu menu-horizontal xl:menu-vertical text-small bg-base-200 w-full xl:sticky xl:top-6"
        >
          ${SETTING_GROUPS.map(
            ({ label }) => html`<li><a href="#${anchorOf(label)}">${label}</a></li>`,
          )}
        </ul>
      </nav>
      <form method="post" action="${path}/site" class="min-w-0" data-guarded>
        ${versionInput(props.version)}
        ${SETTING_GROUPS.map(
          ({ label, settings: all }) =>
            html`<fieldset
              class="border-base-content mb-8 scroll-mt-4 border-t-2 pt-4"
              id="${anchorOf(label)}"
            >
              <legend class="text-h3 pr-3 font-bold">${label}</legend>
              <div class="grid gap-x-6 gap-y-5 sm:grid-cols-2">
                ${all.map((setting) => settingInput(setting, settingAt(settings, setting.path)))}
              </div>
            </fieldset>`,
        )}
        ${saveBar()}
      </form>
    </div>`,
  );
}

const anchorOf = (label: string) => label.toLowerCase().replaceAll(' ', '-');

function settingInput(setting: Setting, value: unknown): Html {
  const { path, type, label, hint, options = [], isOnByItself = false } = setting;
  const name = `set-${path}`;
  const note =
    hint === undefined ? '' : html`<span class="text-small text-(--muted)">${hint}</span>`;
  if (!isEditable(setting, value)) {
    return html`<div class="flex flex-col gap-1">
      <span class="caps-label">${label}</span>
      <p class="text-small text-(--muted)">
        The file has something here that this page cannot show. It stays as it is.
      </p>
    </div>`;
  }
  if (type === 'links') return linkRows(name, label, linksIn(value));
  if (type === 'switch') {
    const isOn = typeof value === 'boolean' ? value : isOnByItself;
    return html`<label class="flex items-start gap-3 sm:col-span-2">
      <input type="hidden" name="${name}" value="" />
      <input
        class="checkbox checkbox-sm mt-1"
        type="checkbox"
        name="${name}"
        value="on"
        ${isOn ? 'checked' : ''}
      />
      <span>${label} ${note}</span>
    </label>`;
  }
  const text = textOf(value);
  const control =
    type === 'choice'
      ? select(name, text, [
          ['', setting.whenEmpty ?? ''],
          ...options.map((option) => [option, labelOf(option)] as [string, string]),
        ])
      : type === 'long-text'
        ? html`<textarea class="textarea field-sizing-content w-full" name="${name}">
${text}</textarea>`
        : html`<input
            class="input w-full"
            type="${type === 'number' ? 'number' : 'text'}"
            ${type === 'number' ? 'min="1"' : ''}
            name="${name}"
            value="${text}"
          />`;
  return html`<label class="flex flex-col gap-1 ${type === 'long-text' ? 'sm:col-span-2' : ''}">
    <span class="caps-label">${label}</span> ${control} ${note}
  </label>`;
}

function select(name: string, value: string, options: [string, string][]): Html {
  const isKnown = options.some(([option]) => option === value);
  const all = isKnown ? options : [[value, value] as [string, string], ...options];
  return html`<select class="select w-full" name="${name}">
    ${all.map(
      ([option, label]) =>
        html`<option value="${option}" ${option === value ? 'selected' : ''}>${label}</option>`,
    )}
  </select>`;
}

const EMPTY_LINK: SettingLink = { label: '', url: '' };

/** The last row is empty, so that a person can add one without the script. */
function linkRows(name: string, label: string, links: SettingLink[]): Html {
  const input = (part: keyof SettingLink, link: SettingLink, hint: string) =>
    html`<input
      class="input min-w-0 flex-1 basis-32"
      name="${name}.${part}"
      value="${link[part]}"
      aria-label="${label}: ${hint}"
      placeholder="${hint}"
    />`;
  return rowList(
    label,
    [...links, EMPTY_LINK].map(
      (link, index) =>
        html`${input('label', link, 'Name')} ${input('url', link, 'Address')}
          <input type="hidden" name="${name}.from" value="${index < links.length ? index : ''}" />`,
    ),
  );
}

function rowList(label: string, rows: Html[], rowStyle = 'items-center'): Html {
  return html`<fieldset class="sm:col-span-2" data-rows-of>
    <legend class="caps-label mb-2">${label}</legend>
    <ul class="grid gap-2" data-rows>
      ${rows.map(
        (row) =>
          html`<li class="flex flex-wrap gap-2 ${rowStyle}" data-row>
            ${row}
            <button class="btn btn-ghost btn-sm" type="button" data-remove-row hidden>
              Remove
            </button>
          </li>`,
      )}
    </ul>
    <button
      class="btn btn-sm btn-outline border-base-content mt-2"
      type="button"
      data-add-row
      hidden
    >
      Add another
    </button>
  </fieldset>`;
}

/** Everything that wompland.json says. Undefined when it has to be repaired by hand first. */
export function contentSettingsPage(
  props: SettingsPageProps,
  config: SiteConfig | undefined,
  text: string,
): Html {
  const path = `${settingsPath(props.shown.site.name)}/content`;
  const raw = disclosure(
    {
      title: 'wompland.json as text',
      isOpen: config === undefined,
      style: 'mt-10 max-w-3xl',
    },
    html`<form method="post" action="${path}/text" data-guarded>
      ${versionInput(props.version)}
      <label class="sr-only" for="config-text">wompland.json</label>
      <textarea
        class="textarea text-small field-sizing-content min-h-60 w-full font-mono"
        id="config-text"
        name="text"
        spellcheck="false"
      >
${text}</textarea>
      <button class="btn btn-outline border-base-content mt-3" type="submit">Save the text</button>
    </form>`,
  );
  if (config === undefined) return settingsLayout(props, 'content', raw);
  return settingsLayout(
    props,
    'content',
    html`${collectionTable(path, config)} ${configForm(path, config, props.version)} ${raw}`,
  );
}

function collectionTable(path: string, { collections }: SiteConfig): Html {
  const rows = Object.entries(collections).map(
    ([name, collection]) =>
      html`<li class="border-base-300 flex flex-wrap items-center gap-x-4 border-b-2 py-3">
        <a class="link font-bold" href="${path}/collections/${name}"
          >${collectionLabel(name, collection)}</a
        >
        <span class="text-small text-(--muted)"
          >${COLLECTION_TYPES[collection.type].label} in
          <code class="font-mono">${collection.folder}</code></span
        >
      </li>`,
  );
  return html`<section class="mb-10 max-w-3xl">
    <div class="mb-3 flex items-center justify-between gap-3">
      <h2 class="text-h3 font-bold">Collections</h2>
      <a class="btn btn-sm btn-primary" href="${path}/new-collection">Add a collection</a>
    </div>
    <ul class="border-base-content border-t-2">
      ${rows}
    </ul>
    ${
      rows.length === 0
        ? html`<p class="py-3 text-(--muted)">
            None yet. A collection is a folder of Markdown files that you edit here.
          </p>`
        : ''
    }
  </section>`;
}

function configForm(path: string, config: SiteConfig, version: string): Html {
  const line = (name: string, label: string, value: string, hint: string) =>
    html`<label class="flex flex-col gap-1">
      <span class="caps-label">${label}</span>
      <input class="input w-full font-mono" name="${name}" value="${value}" spellcheck="false" />
      <span class="text-small text-(--muted)">${hint}</span>
    </label>`;
  const { build, output, editor, media, settings = '' } = config;
  return html`<form method="post" action="${path}" class="max-w-3xl" data-guarded>
    ${versionInput(version)}
    <fieldset class="border-base-content mb-8 border-t-2 pt-4">
      <legend class="text-h3 pr-3 font-bold">Writing</legend>
      <div class="grid gap-x-6 gap-y-5 sm:grid-cols-2">
        <label class="flex flex-col gap-1">
          <span class="caps-label">Editor</span>
          ${select('editor', editor, [
            ['visual', 'Visual, as readers see it'],
            ['markdown', 'Markdown, as it is written'],
          ])}
          <span class="text-small text-(--muted)"
            >You can switch while you write. Both save Markdown.</span
          >
        </label>
        ${line('settings', 'File with the settings', settings, 'For 11ty-mdweb: content/_data/site.json.')}
        ${line('media.folder', 'Folder of pictures', media?.folder ?? '', 'Such as content/uploads.')}
        ${line('media.address', 'Their address on the site', media?.address ?? '', 'Such as /uploads/.')}
      </div>
    </fieldset>
    <fieldset class="border-base-content mb-8 border-t-2 pt-4">
      <legend class="text-h3 pr-3 font-bold">Build</legend>
      <div class="grid gap-x-6 gap-y-5 sm:grid-cols-2">
        ${line('build', 'Command', build, 'What makes the site from its files.')}
        ${line('output', 'Folder with the result', output, 'SiteWomp puts this folder live.')}
      </div>
    </fieldset>
    ${saveBar()}
  </form>`;
}

/** A collection as the form has it. */
export interface TypedCollection {
  name: string;
  label: string;
  type: Collection['type'];
  folder: string;
  fields: TypedField[];
}

export interface TypedField {
  name: string;
  label: string;
  type: FieldType;
  options: string;
  hint: string;
}

const EMPTY_FIELD: TypedField = { name: '', label: '', type: 'text', options: '', hint: '' };

export function typedCollection(name: string, collection: Collection): TypedCollection {
  const { label = '', type, folder } = collection;
  const fields = Object.entries(collection.fields).map(([fieldName, field]): TypedField => {
    const { options = [], ...rest } = typeof field === 'string' ? { type: field } : field;
    return { ...EMPTY_FIELD, name: fieldName, ...rest, options: options.join('\n') } as TypedField;
  });
  return { name, label, type, folder, fields };
}

/** `saved` is the name of one that is already there. */
export function collectionSettingsPage(
  props: SettingsPageProps,
  typed: TypedCollection,
  saved?: string,
): Html {
  const path = `${settingsPath(props.shown.site.name)}/content`;
  const action = saved === undefined ? `${path}/new-collection` : `${path}/collections/${saved}`;
  return settingsLayout(
    props,
    'content',
    html`<p class="mb-3"><a class="link" href="${path}">← Content and build</a></p>
      <h2 class="text-h2 mb-6 font-bold tracking-tight">
        ${saved === undefined ? 'New collection' : typed.label || labelOf(saved)}
      </h2>
      <form method="post" action="${action}" class="max-w-3xl" data-guarded>
        ${versionInput(props.version)}
        <fieldset class="mb-6">
          <legend class="caps-label mb-2">What is in it</legend>
          <div class="grid gap-3 sm:grid-cols-2">
            ${Object.entries(COLLECTION_TYPES).map(
              ([type, { label, hint }]) =>
                html`<label
                  class="border-base-300 has-checked:border-base-content flex items-start gap-3 border-2 p-3"
                >
                  <input
                    class="radio radio-sm mt-1"
                    type="radio"
                    name="type"
                    value="${type}"
                    ${type === typed.type ? 'checked' : ''}
                  />
                  <span
                    ><b class="block">${label}</b>
                    <span class="text-small text-(--muted)">${hint}</span></span
                  >
                </label>`,
            )}
          </div>
        </fieldset>
        <div class="mb-8 grid gap-x-6 gap-y-5 sm:grid-cols-2">
          <label class="flex flex-col gap-1">
            <span class="caps-label">Name</span>
            <input class="input w-full" name="label" value="${typed.label}" placeholder="Recipes" />
            <span class="text-small text-(--muted)">In the menu at the side.</span>
          </label>
          <label class="flex flex-col gap-1">
            <span class="caps-label">Folder</span>
            <input
              class="input w-full font-mono"
              name="folder"
              value="${typed.folder}"
              placeholder="content/recipes"
              spellcheck="false"
              required
            />
            <span class="text-small text-(--muted)">SiteWomp makes it with the first entry.</span>
          </label>
        </div>
        <div class="mb-8">
          ${rowList(
            'Fields',
            [...typed.fields, EMPTY_FIELD].map(fieldRow),
            'border-base-300 flex-col items-start border-2 p-4',
          )}
          <p class="text-small mt-2 max-w-prose text-(--muted)">
            Each one is a name in the lines at the top of a file. In a collection of something else,
            the first one names each entry. The other kinds already have theirs, and you can add
            more.
          </p>
        </div>
        ${saveBar()}
      </form>
      ${saved === undefined ? '' : removal(action, props.version)}`,
  );
}

function fieldRow(field: TypedField): Html {
  const labelled = (label: string, control: Html, style = '') =>
    html`<label class="flex min-w-0 flex-col gap-1 ${style}">
      <span class="caps-label">${label}</span> ${control}
    </label>`;
  const input = (part: 'name' | 'label' | 'hint', style = '') =>
    html`<input class="input w-full ${style}" name="field.${part}" value="${field[part]}" />`;
  const types = FIELD_TYPES.map((type) => [type, FIELD_TYPE_LABELS[type]] as [string, string]);
  const choices = html`<textarea
    class="textarea field-sizing-content min-h-20 w-full"
    name="field.options"
  >
${field.options}</textarea>`;
  return html`<div class="grid w-full gap-4 sm:grid-cols-3">
    ${labelled('Name in the file', input('name', 'font-mono'))}
    ${labelled('Type', select('field.type', field.type, types))}
    ${labelled('Label', input('label'))} ${labelled('Hint', input('hint'), 'sm:col-span-3')}
    ${labelled('Choices, one on each line', choices, 'for-choice sm:col-span-3')}
  </div>`;
}

function removal(action: string, version: string): Html {
  return disclosure(
    { title: 'Remove this collection', isQuiet: true, style: 'mt-8 max-w-md' },
    html`<form method="post" action="${action}/remove">
      ${versionInput(version)}
      <p class="text-small mb-3">It goes away from the admin. Its files stay in the site.</p>
      <button class="btn btn-sm btn-outline border-base-content" type="submit">
        Remove collection
      </button>
    </form>`,
  );
}
