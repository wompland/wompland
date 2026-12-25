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
/** What a site can have in the folders that the admin lists. It is more than ten books of text. */
const MAX_SEEN_BYTES = 16 * 1024 * 1024;

/** What SiteWomp read or wrote last, for as long as a build has the files. */
interface Seen {
  files: Map<string, FileContent | undefined>;
  folders: Map<string, string[]>;
  /** Every file of the site, for who has asked for that. */
  all?: ListedFile[];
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
    const { files } = this.#seenOf(site);
    return this.#unlessBuilding(
      site,
      () => (files.has(path) ? { value: files.get(path) } : undefined),
      async (workspace) => {
        const isThere = (await workspace.sizeOf(path)) !== undefined;
        const content = isThere ? await workspace.read(path) : undefined;
        files.set(path, content);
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
    const { files, folders } = this.#seenOf(site);
    const listed = (names: string[]) =>
      new Map(
        names.flatMap((name) => {
          const content = files.get(`${folder}/${name}`);
          return content === undefined ? [] : [[name, content] as const];
        }),
      );
    return this.#unlessBuilding(
      site,
      () => {
        const names = folders.get(folder);
        return names === undefined ? undefined : { value: listed(names) };
      },
      async (workspace) => {
        const names = (await workspace.namesIn(folder)).filter(
          (name) => name.endsWith(ending) && !name.startsWith('.'),
        );
        for (const name of names) {
          const path = `${folder}/${name}` as FilePath;
          files.set(path, await workspace.read(path));
          if (textBytesIn(files) > MAX_SEEN_BYTES) {
            files.clear();
            throw new SiteProblem(`${folder} has too much text to list here.`);
          }
        }
        folders.set(folder, names);
        return listed(names);
      },
    );
  }

  /** Publishes a change. Waits for a build that has the files. */
  async save(site: Site, save: Save, author: string): Promise<void> {
    await this.#editor.save(site, save, author);
    const seen = this.#seenOf(site);
    const { files, folders } = seen;
    const changed = new Set([...save.deletions, ...save.writes].map(({ path }) => path));
    const written = save.writes.map(({ path, content }) => ({
      path,
      size: Buffer.byteLength(content),
    }));
    seen.all &&= [...seen.all.filter(({ path }) => !changed.has(path)), ...written];
    for (const { path } of save.deletions) files.set(path, undefined);
    for (const { path, content } of save.writes) {
      if (typeof content !== 'string') continue;
      const size = Buffer.byteLength(content);
      files.set(path, { version: hashOf(content), size, text: content });
      const [, folder = '', name = ''] = /^(.*)\/([^/]+)$/.exec(path) ?? [];
      const names = folders.get(folder);
      if (names !== undefined && !names.includes(name)) names.push(name);
    }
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
    const seen = this.#seen.get(name) ?? { files: new Map(), folders: new Map() };
    // The one that was used last goes to the end.
    this.#seen.delete(name);
    this.#seen.set(name, seen);
    const [oldest] = this.#seen.keys();
    if (this.#seen.size > MAX_SITES_SEEN && oldest !== undefined) this.#seen.delete(oldest);
    return seen;
  }
}

function textBytesIn(files: Seen['files']): number {
  return files.values().reduce((sum, file) => sum + (file?.text === undefined ? 0 : file.size), 0);
}
