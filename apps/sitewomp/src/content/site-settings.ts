import { isDeepStrictEqual } from 'node:util';

import { SiteProblem } from '../site-problem.ts';
import { textOf } from './post-kinds.ts';

export type SettingType = 'text' | 'long-text' | 'number' | 'switch' | 'choice' | 'links';

export interface Setting {
  /** The names that lead to it in the file, such as `person.name`. */
  path: string;
  type: SettingType;
  label: string;
  hint?: string;
  options?: string[];
  /** What a choice means that nobody made. */
  whenEmpty?: string;
  /** Whether a switch that the file does not name is on. */
  isOnByItself?: boolean;
}

export interface SettingGroup {
  id: string;
  label: string;
  settings: Setting[];
}

export interface SettingLink {
  label: string;
  url: string;
}

export type SiteSettings = Record<string, unknown>;

/** What 11ty-mdweb reads from its `site.json`. */
export const SETTING_GROUPS: SettingGroup[] = [
  {
    id: 'site',
    label: 'The site',
    settings: [
      { path: 'title', type: 'text', label: 'Title' },
      { path: 'tagline', type: 'text', label: 'Tagline' },
      {
        path: 'url',
        type: 'text',
        label: 'Address',
        hint: 'Where the site lives, such as https://example.com. Feeds and links to it use this.',
      },
      { path: 'language', type: 'text', label: 'Language', hint: 'Such as en.' },
      { path: 'timezone', type: 'text', label: 'Time zone', hint: 'Such as America/Chicago.' },
      {
        path: 'colorTheme',
        type: 'choice',
        label: 'Look',
        options: ['paper', 'slate', 'terminal'],
        whenEmpty: 'Mono',
      },
      { path: 'icon', type: 'text', label: 'Icon', hint: 'The address of a picture.' },
    ],
  },
  {
    id: 'person',
    label: 'The person',
    settings: [
      { path: 'person.name', type: 'text', label: 'Name' },
      { path: 'person.photo', type: 'text', label: 'Picture', hint: 'The address of a picture.' },
      { path: 'person.note', type: 'long-text', label: 'About' },
      { path: 'person.links', type: 'links', label: 'Profiles elsewhere' },
    ],
  },
  {
    id: 'menus',
    label: 'Menus',
    settings: [
      { path: 'menus.primary', type: 'links', label: 'Main menu' },
      { path: 'menus.footer', type: 'links', label: 'Footer' },
    ],
  },
  {
    id: 'reading',
    label: 'Lists and feeds',
    settings: [
      {
        path: 'homepage',
        type: 'text',
        label: 'Page at the front',
        hint: 'The name of a page, such as welcome. Empty for the posts.',
      },
      {
        path: 'postsPage',
        type: 'text',
        label: 'Page of the posts',
        hint: 'The name of the page that lists the posts, when another one is at the front.',
      },
      {
        path: 'homeIntro',
        type: 'text',
        label: 'Words above the posts',
        hint: 'The name of a page whose text is there.',
      },
      { path: 'postsPerPage', type: 'number', label: 'Posts on a page' },
      { path: 'feedSize', type: 'number', label: 'Posts in a feed' },
      {
        path: 'feedUpdatePeriod',
        type: 'choice',
        label: 'Feed readers look',
        options: ['hourly', 'daily', 'weekly', 'monthly', 'yearly'],
      },
      { path: 'feedUpdateFrequency', type: 'number', label: 'Times in that period' },
      {
        path: 'llmsTxt',
        type: 'switch',
        label: 'Tell AI tools what is here, in llms.txt',
        isOnByItself: true,
      },
    ],
  },
  {
    id: 'addresses',
    label: 'Addresses of lists',
    settings: [
      { path: 'tagBase', type: 'text', label: 'Tags', hint: 'tag gives /tag/music/.' },
      { path: 'categoryBase', type: 'text', label: 'Categories' },
      { path: 'wikiBase', type: 'text', label: 'Wiki' },
    ],
  },
  {
    id: 'indieweb',
    label: 'IndieWeb',
    settings: [
      { path: 'webmentionsSend', type: 'switch', label: 'Send webmentions', isOnByItself: true },
      { path: 'indieweb.webmention', type: 'text', label: 'Webmention endpoint' },
      { path: 'indieweb.pingback', type: 'text', label: 'Pingback endpoint' },
      { path: 'indieweb.indieauthMetadata', type: 'text', label: 'IndieAuth metadata' },
      { path: 'indieweb.authorizationEndpoint', type: 'text', label: 'Authorization endpoint' },
      { path: 'indieweb.tokenEndpoint', type: 'text', label: 'Token endpoint' },
      { path: 'notifyServer', type: 'text', label: 'Server that tells feed readers' },
    ],
  },
];

export function parseSettings(text: string | undefined): SiteSettings {
  if (text === undefined) return {};
  try {
    const settings: unknown = JSON.parse(text);
    if (typeof settings === 'object' && settings !== null && !Array.isArray(settings)) {
      return settings as SiteSettings;
    }
  } catch {
    // The person reads the same either way.
  }
  throw new SiteProblem('The settings of the site are not valid JSON.');
}

export function settingAt(settings: SiteSettings, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (value, name) => (isObject(value) && Object.hasOwn(value, name) ? value[name] : undefined),
      settings,
    );
}

/** Whether a form can show the value. Any other one stays as it is. */
export function isEditable({ type }: Setting, value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (type === 'links') return Array.isArray(value) && value.every(isObject);
  if (type === 'switch') return typeof value === 'boolean';
  if (type === 'number') return typeof value === 'number';
  return typeof value === 'string' || typeof value === 'number';
}

export const linksIn = (value: unknown): SettingLink[] =>
  (Array.isArray(value) ? value : []).map((link: unknown) => {
    const { label, url } = isObject(link) ? link : {};
    return { label: textOf(label), url: textOf(url) };
  });

/** `settings` with another value. The names of a file stay in their order, also those that SiteWomp does not know. */
export function withSetting(settings: SiteSettings, path: string, value: unknown): SiteSettings {
  const current = settingAt(settings, path);
  // An empty text and none say the same, and a file keeps the one it has.
  if (isDeepStrictEqual(current, value) || ((current ?? '') === '' && value === undefined)) {
    return settings;
  }
  const [name = '', ...rest] = path.split('.');
  if (rest.length === 0) {
    const { [name]: _, ...others } = settings;
    if (value === undefined) return others;
    return { ...settings, [name]: value };
  }
  const inner = isObject(settings[name]) ? settings[name] : {};
  return { ...settings, [name]: withSetting(inner, rest.join('.'), value) };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
