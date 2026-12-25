import type { FilePath } from '../file-path.ts';
import { hashOf } from '../hash.ts';
import type { Publisher } from '../publisher.ts';
import type { ListedFile, Save, SiteEditor } from '../site-editor.ts';
import { SiteProblem } from '../site-problem.ts';
import type { Site, SiteName } from '../site.ts';
import { WorkspaceFiles, type FileContent } from '../workspace-files.ts';

/** The files are not at hand during a build, and nobody has seen these before it. */
export class BuildIsRunning extends Error {}

/** Of how many sites it keeps that. */
const MAX_SITES_SEEN = 8;
/** How much text it keeps of all sites together. The server has 512 MB, and a text can need two bytes for each. */
const MAX_BYTES = 32 * 1024 * 1024;
/** What a site can have in the folders that the admin lists. It is more than ten books of text. */
const MAX_BYTES_OF_SITE = 16 * 1024 * 1024;
const MAX_FILES_OF_SITE = 10_000;

/** What SiteWomp read or wrote last, for as long as a build has the files. */
class Seen {
  readonly #files = new Map<string, FileContent | undefined>();
  readonly folders = new Map<string, string[]>();
  /** Every file of the site, for who has asked for that. */
  all?: ListedFile[];
  #bytes = 0;

  get bytes(): number {
    return this.#bytes;
  }

  get isTooMuch(): boolean {
    return this.#bytes > MAX_BYTES_OF_SITE || this.#files.size > MAX_FILES_OF_SITE;
  }

  has(path: string): boolean {
    return this.#files.has(path);
  }

  get(path: string): FileContent | undefined {
    return this.#files.get(path);
  }

  /** `content` is undefined for a file that is not there. */
  set(path: string, content: FileContent | undefined): void {
    this.#bytes += textBytesOf(content) - textBytesOf(this.#files.get(path));
    this.#files.set(path, content);
  }

  delete(path: string): void {
    this.set(path, undefined);
    this.#files.delete(path);
  }

  /** A folder is only known together with its files. */
  forget(): void {
    this.#files.clear();
    this.folders.clear();
    this.#bytes = 0;
  }
}

/** Reads and changes the content of sites. Reading never waits for a build. */
export class ContentFiles {
  readonly #publisher: Publisher;
  readonly #editor: SiteEditor;
  readonly #seen = new Map<SiteName, Seen>();

  constructor({ publisher, editor }: { publisher: Publisher; editor: SiteEditor }) {
    this.#publisher = publisher;
    this.#editor = editor;
  }

  /** Undefined when there is no such file. */
  read(site: Site, path: FilePath): Promise<FileContent | undefined> {
    const seen = this.#seenOf(site);
    return this.#unlessBuilding(
      site,
      () => (seen.has(path) ? { value: seen.get(path) } : undefined),
      async (workspace) => {
        const isThere = (await workspace.sizeOf(path)) !== undefined;
        const content = isThere ? await workspace.read(path) : undefined;
        seen.set(path, content);
        this.#makeRoom(seen);
        return content;
      },
    );
  }

  /** Every file but those that git ignores. */
  async all(site: Site): Promise<ListedFile[]> {
    const seen = this.#seenOf(site);
    if (!this.#publisher.isBusy(site)) seen.all = await this.#editor.list(site);
    if (seen.all === undefined) throw new BuildIsRunning();
    return seen.all;
  }

  /** The files right in a folder whose names end in `ending`, by name. */
  list(site: Site, folder: string, ending: string): Promise<Map<string, FileContent>> {
    const seen = this.#seenOf(site);
    const listed = (names: string[]) =>
      new Map(
        names.flatMap((name) => {
          const content = seen.get(`${folder}/${name}`);
          return content === undefined ? [] : [[name, content] as const];
        }),
      );
    return this.#unlessBuilding(
      site,
      () => {
        const names = seen.folders.get(folder);
        return names === undefined ? undefined : { value: listed(names) };
      },
      async (workspace) => {
        const names = (await workspace.namesIn(folder)).filter(
          (name) => name.endsWith(ending) && !name.startsWith('.'),
        );
        // Files that a push took away do not count.
        const gone = new Set(seen.folders.get(folder)).difference(new Set(names));
        for (const name of gone) seen.delete(`${folder}/${name}`);
        for (const name of names) {
          const path = `${folder}/${name}` as FilePath;
          seen.set(path, await workspace.read(path));
          if (seen.isTooMuch) {
            seen.forget();
            throw new SiteProblem(`${folder} has too much text or too many files to list here.`);
          }
        }
        seen.folders.set(folder, names);
        this.#makeRoom(seen);
        return listed(names);
      },
    );
  }

  /** Publishes a change. Waits for a build that has the files. */
  async save(site: Site, save: Save, author: string): Promise<void> {
    await this.#editor.save(site, save, author);
    const seen = this.#seenOf(site);
    const changed = new Set([...save.deletions, ...save.writes].map(({ path }) => path));
    const written = save.writes.map(({ path, content }) => ({
      path,
      size: Buffer.byteLength(content),
    }));
    seen.all &&= [...seen.all.filter(({ path }) => !changed.has(path)), ...written];
    for (const { path } of save.deletions) seen.set(path, undefined);
    for (const { path, content } of save.writes) {
      if (typeof content !== 'string') continue;
      const size = Buffer.byteLength(content);
      seen.set(path, { version: hashOf(content), size, text: content });
      const [, folder = '', name = ''] = /^(.*)\/([^/]+)$/.exec(path) ?? [];
      const names = seen.folders.get(folder);
      if (names !== undefined && !names.includes(name)) names.push(name);
    }
    this.#makeRoom(seen);
  }

  async #unlessBuilding<T>(
    site: Site,
    seen: () => { value: T } | undefined,
    read: (workspace: WorkspaceFiles) => Promise<T>,
  ): Promise<T> {
    if (!this.#publisher.isBusy(site)) {
      return this.#publisher.withWorkspace(site, (root) => read(new WorkspaceFiles(root)));
    }
    const last = seen();
    if (last === undefined) throw new BuildIsRunning();
    return last.value;
  }

  #seenOf({ name }: Site): Seen {
    const seen = this.#seen.get(name) ?? new Seen();
    // The one that was used last goes to the end.
    this.#seen.delete(name);
    this.#seen.set(name, seen);
    const [oldest] = this.#seen.keys();
    if (this.#seen.size > MAX_SITES_SEEN && oldest !== undefined) this.#seen.delete(oldest);
    return seen;
  }

  /** Forgets the sites that were used longest ago, until the rest is not too much. */
  #makeRoom(changed: Seen): void {
    if (changed.isTooMuch) changed.forget();
    let bytes = this.#seen.values().reduce((sum, seen) => sum + seen.bytes, 0);
    for (const [name, seen] of this.#seen) {
      if (bytes <= MAX_BYTES) return;
      this.#seen.delete(name);
      bytes -= seen.bytes;
    }
  }
}

const textBytesOf = (file: FileContent | undefined) => (file?.text === undefined ? 0 : file.size);
