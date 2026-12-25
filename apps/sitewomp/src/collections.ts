import { readEntry, writeEntry, type EntryContent } from './entry-text.ts';
import { parseFilePath, type FilePath } from './file-path.ts';
import type { Publisher } from './publisher.ts';
import { readSiteConfig, titleFieldOf, type Collection } from './site-config.ts';
import type { FileWrite, SiteEditor } from './site-editor.ts';
import { SiteProblem } from './site-problem.ts';
import type { Site } from './site.ts';
import { MAX_TEXT_BYTES, WorkspaceFiles } from './workspace-files.ts';

const ENDING = '.md';
/** In characters of up to four bytes. A file name can have 255 bytes. */
const MAX_NAME_LENGTH = 60;

export interface ListedEntry {
  /** The file name without `.md`. */
  name: string;
  title: string;
}

export interface Entry extends EntryContent {
  version: string;
}

export interface EntryPlace {
  site: Site;
  collection: Collection;
  /** The file name without `.md`. */
  name: string;
}

/** What a person edits in the admin: the Markdown files in the folders that `wompland.json` names. */
export class Collections {
  readonly #publisher: Publisher;
  readonly #editor: SiteEditor;

  constructor({ publisher, editor }: { publisher: Publisher; editor: SiteEditor }) {
    this.#publisher = publisher;
    this.#editor = editor;
  }

  /** None for a site whose config has to be repaired first. Its build says what is wrong with it. */
  async of(site: Site): Promise<Record<string, Collection>> {
    try {
      const { collections } = await this.#publisher.withWorkspace(site, readSiteConfig);
      return collections;
    } catch (error) {
      if (error instanceof SiteProblem) return {};
      throw error;
    }
  }

  /** By title. */
  list(site: Site, collection: Collection): Promise<ListedEntry[]> {
    return this.#publisher.withWorkspace(site, async (root) => {
      const files = new WorkspaceFiles(root);
      const entries: ListedEntry[] = [];
      for (const fileName of await files.namesIn(collection.folder)) {
        const name = fileName.slice(0, -ENDING.length);
        const path = pathOf(collection, name);
        const isEntry = fileName.endsWith(ENDING) && !fileName.startsWith('.');
        if (!isEntry || path === undefined) continue;
        entries.push({ name, title: titleIn((await files.read(path)).text, collection) ?? name });
      }
      return entries.toSorted((a, b) => a.title.localeCompare(b.title, 'en'));
    });
  }

  /** Undefined when there is no such entry. */
  async open(site: Site, collection: Collection, name: string): Promise<Entry | undefined> {
    const file = await this.#read(site, collection, name);
    if (file === undefined) return undefined;
    return { version: file.version, ...readEntry(file.text, Object.keys(collection.fields)) };
  }

  /** Publishes a change to the version that the person saw. The rest of the file stays as it is. */
  async change(
    { site, collection, name }: EntryPlace,
    { version, ...content }: Entry,
    author: string,
  ): Promise<void> {
    const file = await this.#read(site, collection, name);
    if (file === undefined) {
      throw new SiteProblem('This was deleted in the meantime. Copy your text into a new entry.');
    }
    const text = writeEntry(file.text, content);
    if (text === file.text) return;
    const refusal = 'It was not saved, because it changed after you opened it.';
    await this.#save(site, { path: file.path, text, version }, author, refusal);
  }

  /** Publishes a new entry, and gives its name. */
  async add(
    site: Site,
    collection: Collection,
    content: EntryContent,
    author: string,
  ): Promise<string> {
    const titleField = titleFieldOf(collection);
    const name = nameFor(content.fields[titleField] ?? '');
    const path = pathOf(collection, name);
    if (name === '' || path === undefined) {
      throw new SiteProblem(
        `Its ${titleField} needs a letter or a digit, for the name of its file.`,
      );
    }
    const refusal = `There is already an entry with the file name ${name}. Change the ${titleField}.`;
    await this.#save(site, { path, text: writeEntry('', content) }, author, refusal);
    return name;
  }

  async remove(
    { site, collection, name }: EntryPlace,
    version: string,
    author: string,
  ): Promise<void> {
    const file = await this.#read(site, collection, name);
    // Such as after a second tap on the button.
    if (file === undefined) return;
    if (file.version !== version) {
      throw new SiteProblem('It was not deleted, because it changed after you opened it.');
    }
    const deletions = [{ path: file.path, version }];
    await this.#editor.save(site, { writes: [], deletions }, author);
  }

  async #read(site: Site, collection: Collection, name: string) {
    const path = pathOf(collection, name);
    return path === undefined ? undefined : this.#readAt(site, path);
  }

  #readAt(site: Site, path: FilePath) {
    return this.#publisher.withWorkspace(site, async (root) => {
      const files = new WorkspaceFiles(root);
      if ((await files.sizeOf(path)) === undefined) return undefined;
      const { text, version } = await files.read(path);
      if (text === undefined) throw new SiteProblem('It is not text, or it is too long to show.');
      return { path, text, version };
    });
  }

  /** `refusal` is for the person when another version is there than the one that they saw. */
  async #save(site: Site, write: FileWrite, author: string, refusal: string): Promise<void> {
    if (Buffer.byteLength(write.text) > MAX_TEXT_BYTES) {
      throw new SiteProblem('It is too long. A file can have 256 KB of text.');
    }
    try {
      await this.#editor.save(site, { writes: [write], deletions: [] }, author);
    } catch (error) {
      if (!(error instanceof SiteProblem)) throw error;
      const file = await this.#readAt(site, write.path);
      // A second tap on the button sends the same text again.
      if (file?.text === write.text) return;
      throw file === undefined ? error : new SiteProblem(refusal);
    }
  }
}

function pathOf({ folder }: Collection, name: string): FilePath | undefined {
  return name.includes('/') ? undefined : parseFilePath(`${folder}/${name}${ENDING}`);
}

/** The first field. Undefined when it is empty or the front matter cannot be read. */
function titleIn(text: string | undefined, collection: Collection): string | undefined {
  const titleField = titleFieldOf(collection);
  try {
    return readEntry(text ?? '', [titleField]).fields[titleField] || undefined;
  } catch (error) {
    if (error instanceof SiteProblem) return undefined;
    throw error;
  }
}

/** Such as `my-cafe` for `My Café!`. It becomes a part of the address of the page. */
function nameFor(title: string): string {
  const words = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .match(/[\p{L}\p{M}\p{N}]+/gu);
  // By whole characters, because half of one is no text.
  return [...(words ?? []).join('-')].slice(0, MAX_NAME_LENGTH).join('').replace(/-$/, '');
}
