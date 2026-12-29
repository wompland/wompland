import { setImmediate } from 'node:timers/promises';

import { parseFilePath, type FilePath } from '../file-path.ts';
import { CONFIG_FILE, parseSiteConfig, type Collection, type SiteConfig } from '../site-config.ts';
import type { FileWrite } from '../site-editor.ts';
import { SiteProblem } from '../site-problem.ts';
import type { Site, SiteName } from '../site.ts';
import { TurnsByName } from '../turns.ts';
import { MAX_TEXT_BYTES, type FileContent } from '../workspace-files.ts';
import type { ContentFiles } from './content-files.ts';
import {
  readEntry,
  writeEntry,
  type EntryChange,
  type EntryContent,
  type FrontMatter,
} from './entry-text.ts';

const ENDING = '.md';
/** In characters of up to four bytes. A file name can have 255 bytes. */
const MAX_NAME_LENGTH = 60;

export interface Entry extends EntryContent {
  /** The file name without `.md`. */
  name: string;
  version: string;
  /** Why it cannot be opened. Its content is empty then. */
  problem?: string;
}

export interface EntryPlace {
  site: Site;
  collection: Collection;
  /** The file name without `.md`. */
  name: string;
}

export interface EntryEdit {
  /** The version that the person saw. */
  version: string;
  /** What changes in the front matter, which can be another one than the person saw. */
  data: (current: FrontMatter) => FrontMatter;
  body: string;
}

export interface NewEntry extends EntryChange {
  name: string;
  /** Whether it gets another name when this one is taken. */
  canRename: boolean;
}

/** What a person edits in the admin: the Markdown files in the folders that `wompland.json` names. */
export class Collections {
  readonly #files: ContentFiles;
  /** The texts of a site can take much memory, so only one list of them is made at a time. */
  readonly #lists = new TurnsByName<SiteName>();

  constructor(files: ContentFiles) {
    this.#files = files;
  }

  /** Undefined for a site whose config has to be repaired first. Its build says what is wrong with it. */
  async configOf(site: Site): Promise<SiteConfig | undefined> {
    try {
      const file = await this.#files.read(site, CONFIG_FILE as FilePath);
      return file?.text === undefined ? undefined : parseSiteConfig(file.text);
    } catch (error) {
      if (error instanceof SiteProblem) return undefined;
      throw error;
    }
  }

  /**
   * Gives what `take` makes of each entry. All entries together can need more memory than the server
   * has, so `take` gives only what the caller needs. Others get their turn between two entries.
   */
  list<T>(site: Site, collection: Collection, take: (entry: Entry) => T): Promise<T[]> {
    return this.#lists.take(site.name, () => this.#takeEach(site, collection, take));
  }

  async #takeEach<T>(site: Site, collection: Collection, take: (entry: Entry) => T) {
    const files = await this.#files.list(site, collection.folder, ENDING);
    const taken: T[] = [];
    for (const [fileName, file] of files) {
      const name = fileName.slice(0, -ENDING.length);
      if (pathOf(collection, name) === undefined) continue;
      taken.push(take(entryIn(name, file)));
      await setImmediate();
    }
    return taken;
  }

  /**
   * What `change` makes of the text of every entry, for those where that is something else. Only one that
   * is no text stops it, because nobody can say what is in it.
   */
  rewrite(
    site: Site,
    collections: Collection[],
    change: (text: string) => string,
  ): Promise<FileWrite[]> {
    return this.#lists.take(site.name, async () => {
      const writes: FileWrite[] = [];
      for (const { folder } of collections) {
        for (const [name, { text, version }] of await this.#files.list(site, folder, ENDING)) {
          const path = parseFilePath(`${folder}/${name}`);
          if (path === undefined) continue;
          if (text === undefined) throw new SiteProblem(`${path} is not text, or it is too long.`);
          const content = change(text);
          if (content !== text) writes.push({ path, content, version });
          await setImmediate();
        }
      }
      return writes;
    });
  }

  /** Undefined when there is no such entry. */
  async open({ site, collection, name }: EntryPlace): Promise<Entry | undefined> {
    const file = await this.#read(site, collection, name);
    return file && { name, version: file.version, ...readEntry(file.text) };
  }

  /** Publishes a change to the version that the person saw. The rest of the file stays as it is. */
  async change({ site, collection, name }: EntryPlace, edit: EntryEdit, author: string) {
    const file = await this.#read(site, collection, name);
    if (file === undefined) {
      throw new SiteProblem('This was deleted in the meantime. Copy your text into a new entry.');
    }
    const data = edit.data(readEntry(file.text).data);
    const content = writeEntry(file.text, { data, body: edit.body });
    if (content === file.text) return;
    const refusal = 'It was not saved, because it changed after you opened it.';
    await this.#save(site, { path: file.path, content, version: edit.version }, author, refusal);
  }

  /** Publishes a new entry, and gives its name. */
  async add(site: Site, collection: Collection, entry: NewEntry, author: string): Promise<string> {
    const { canRename, ...change } = entry;
    const content = writeEntry('', change);
    for (let count = 1; ; count++) {
      const name = count === 1 ? entry.name : `${entry.name}-${count}`;
      const path = pathOf(collection, name);
      if (name === '' || path === undefined) {
        throw new SiteProblem('It needs a letter or a digit, for the name of its file.');
      }
      const there = await this.#files.read(site, path);
      if (canRename && there !== undefined && there.text !== content) continue;
      const refusal = `There is already an entry with the file name ${name}. Use another one.`;
      await this.#save(site, { path, content }, author, refusal);
      return name;
    }
  }

  async remove({ site, collection, name }: EntryPlace, version: string, author: string) {
    const file = await this.#read(site, collection, name);
    // Such as after a second tap on the button.
    if (file === undefined) return;
    refuseOtherVersion(file.version, version);
    const deletions = [{ path: file.path, version }];
    await this.#files.save(site, { writes: [], deletions }, author);
  }

  /** Moves an entry to the same name in another folder, or to the next free one. */
  async move(place: EntryPlace, to: Collection, version: string, author: string): Promise<void> {
    const { site, collection, name } = place;
    const file = await this.#read(site, collection, name);
    if (file === undefined) return;
    refuseOtherVersion(file.version, version);
    for (let count = 1; ; count++) {
      const path = pathOf(to, count === 1 ? name : `${name}-${count}`);
      if (path === undefined) throw new SiteProblem('It cannot be moved.');
      if ((await this.#files.read(site, path)) !== undefined) continue;
      const save = {
        writes: [{ path, content: file.text }],
        deletions: [{ path: file.path, version }],
      };
      return this.#files.save(site, save, author);
    }
  }

  async #read(site: Site, collection: Collection, name: string) {
    const path = pathOf(collection, name);
    const file = path && (await this.#files.read(site, path));
    return file && { path, version: file.version, text: asText(file.text) };
  }

  /** `refusal` is for the person when another version is there than the one that they saw. */
  async #save(site: Site, write: FileWrite, author: string, refusal: string): Promise<void> {
    if (Buffer.byteLength(write.content) > MAX_TEXT_BYTES) {
      throw new SiteProblem('It is too long. A file can have 256 KB of text.');
    }
    try {
      await this.#files.save(site, { writes: [write], deletions: [] }, author);
    } catch (error) {
      if (!(error instanceof SiteProblem)) throw error;
      const file = await this.#files.read(site, write.path);
      // A second tap on the button sends the same text again.
      if (file !== undefined && file.text === write.content) return;
      throw file === undefined ? error : new SiteProblem(refusal);
    }
  }
}

function entryIn(name: string, { text, version }: FileContent): Entry {
  try {
    return { name, version, ...readEntry(asText(text)) };
  } catch (error) {
    if (!(error instanceof SiteProblem)) throw error;
    return { name, version, data: {}, body: '', problem: error.message };
  }
}

/** Where 11ty-mdweb keeps what was deleted, away from the site. */
export function trashOf(collection: Collection): Collection | undefined {
  if (collection.type === 'custom') return undefined;
  const [, parent = '', name = ''] = /^(.*\/)?([^/]+)$/.exec(collection.folder) ?? [];
  return { ...collection, folder: `${parent}_trash/${name}` };
}

function asText(text: string | undefined): string {
  if (text === undefined) throw new SiteProblem('It is not text, or it is too long to show.');
  return text;
}

function refuseOtherVersion(current: string, seen: string): void {
  if (current !== seen) {
    throw new SiteProblem('It was not deleted, because it changed after you opened it.');
  }
}

function pathOf({ folder }: Collection, name: string): FilePath | undefined {
  return name.includes('/') ? undefined : parseFilePath(`${folder}/${name}${ENDING}`);
}

/** Such as `my-cafe` for `My Café!`. It becomes a part of the address of the page. */
export function fileNameFor(text: string): string {
  const words = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .match(/[\p{L}\p{M}\p{N}]+/gu);
  // By whole characters, because half of one is no text.
  return [...(words ?? []).join('-')].slice(0, MAX_NAME_LENGTH).join('').replace(/-$/, '');
}
