import { readFileSync } from 'node:fs';

import type { ListConfig } from './types.ts';

export interface Whitelist {
  lists: ListConfig[];
  byUrl: Map<string, ListConfig>;
  bySlug: Map<string, ListConfig>;
}

export const EMPTY_WHITELIST: Whitelist = {
  lists: [],
  byUrl: new Map(),
  bySlug: new Map(),
};

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Parses whitelist.json: an array of `{ url, slug?, title?, description? }` entries. Throws on anything malformed, so a bad edit
 * never replaces a good whitelist.
 */
export function parseWhitelist(text: string): Whitelist {
  const json: unknown = JSON.parse(text);
  if (!Array.isArray(json)) throw new Error('whitelist.json must be an array');
  const lists = json.map(parseEntry);
  const byUrl = indexBy(lists, 'url');
  const bySlug = indexBy(lists, 'slug');
  return { lists, byUrl, bySlug };
}

function parseEntry(raw: unknown, index: number): ListConfig {
  const entry = raw as Record<string, unknown> | null;
  if (typeof entry?.url !== 'string') throw new Error(`entry ${index}: "url" must be a string`);
  const url = new URL(entry.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`entry ${index}: url must be http(s)`);
  }
  const slug = typeof entry.slug === 'string' ? entry.slug : slugFromUrl(url);
  if (!SLUG_PATTERN.test(slug)) {
    throw new Error(`entry ${index}: slug "${slug}" must be lowercase letters, digits and dashes`);
  }
  return { url: entry.url, slug, ...optionalText(entry) };
}

function optionalText(entry: Record<string, unknown>): Pick<ListConfig, 'title' | 'description'> {
  const out: Pick<ListConfig, 'title' | 'description'> = {};
  if (typeof entry.title === 'string') out.title = entry.title;
  if (typeof entry.description === 'string') out.description = entry.description;
  return out;
}

function indexBy(lists: ListConfig[], key: 'url' | 'slug'): Map<string, ListConfig> {
  const index = new Map<string, ListConfig>();
  for (const list of lists) {
    if (index.has(list[key])) throw new Error(`duplicate ${key}: ${list[key]}`);
    index.set(list[key], list);
  }
  return index;
}

/** `https://public.andrewshell.org/pxlarea.opml` becomes `public-andrewshell-org-pxlarea`. */
export function slugFromUrl(url: URL): string {
  const path = url.pathname.replace(/\.opml$/i, '').replace(/\/(subscriptions)?$/i, '');
  return `${url.hostname}${path}`
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Where the watcher keeps the last whitelist text that parsed, across restarts. */
export interface Settings {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
}

export interface WhitelistWatcherOptions {
  path: string;
  settings: Settings;
  onChange: (whitelist: Whitelist) => void;
  log: (msg: string) => void;
}

const SAVED_KEY = 'whitelist';
const RELOAD_MS = 30_000;

/**
 * Keeps the whitelist current without a restart by re-reading the file every 30
 * seconds. Every whitelist that parses is saved, so a bad file at boot falls back to it.
 */
export class WhitelistWatcher {
  private readonly options: WhitelistWatcherOptions;
  private whitelist = EMPTY_WHITELIST;
  private lastText: string | null = null;
  private timer: NodeJS.Timeout | undefined;

  constructor(options: WhitelistWatcherOptions) {
    this.options = options;
  }

  current(): Whitelist {
    return this.whitelist;
  }

  start(): void {
    this.whitelist = savedCopy(this.options.settings) ?? EMPTY_WHITELIST;
    if (!this.reload()) this.announceSaved();
    this.timer = setInterval(() => this.reload(), RELOAD_MS);
    this.timer.unref();
  }

  close(): void {
    clearInterval(this.timer);
  }

  /** Returns true when the file held a new whitelist that parsed. */
  private reload(): boolean {
    const text = this.read();
    if (text === null || text === this.lastText) return false;
    this.lastText = text;
    const parsed = tryParse(text);
    if (parsed instanceof Error) {
      this.options.log(
        `whitelist: ignoring invalid file, serving ${this.whitelist.lists.length} list(s) until it is fixed: ${parsed.message}`,
      );
      return false;
    }
    this.saveCopy(text);
    this.apply(parsed, `whitelist: loaded ${parsed.lists.length} list(s)`);
    return true;
  }

  /** Best-effort: a failed save must not stop a valid file from being served. */
  private saveCopy(text: string): void {
    try {
      this.options.settings.set(SAVED_KEY, text);
    } catch (err) {
      this.options.log(`whitelist: could not save the last good copy: ${(err as Error).message}`);
    }
  }

  /** At boot, with no usable file, serves the last whitelist that parsed. */
  private announceSaved(): void {
    const count = this.whitelist.lists.length;
    if (count === 0) {
      this.options.log('whitelist: no saved lists to fall back on, serving none');
      return;
    }
    this.apply(this.whitelist, `whitelist: serving ${count} list(s) from the last good copy`);
  }

  private apply(whitelist: Whitelist, message: string): void {
    this.whitelist = whitelist;
    this.options.log(message);
    this.options.onChange(whitelist);
  }

  private read(): string | null {
    try {
      return readFileSync(this.options.path, 'utf8');
    } catch (err) {
      if (this.lastText !== '') {
        this.options.log(`whitelist: cannot read ${this.options.path}: ${(err as Error).message}`);
      }
      this.lastText = '';
      return null;
    }
  }
}

function savedCopy(settings: Settings): Whitelist | undefined {
  const parsed = tryParse(settings.get(SAVED_KEY) ?? '');
  return parsed instanceof Error ? undefined : parsed;
}

function tryParse(text: string): Whitelist | Error {
  try {
    return parseWhitelist(text);
  } catch (err) {
    return err as Error;
  }
}
