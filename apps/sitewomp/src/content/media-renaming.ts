import { basename, dirname, extname } from 'node:path';

import { parseFilePath, type FilePath } from '../file-path.ts';
import type { Publisher } from '../publisher.ts';
import type { Media, SiteConfig } from '../site-config.ts';
import type { FileWrite } from '../site-editor.ts';
import { SiteProblem } from '../site-problem.ts';
import type { Site } from '../site.ts';
import { WorkspaceFiles } from '../workspace-files.ts';
import { fileNameFor, trashOf, type Collections } from './collections.ts';
import type { ContentFiles } from './content-files.ts';
import { addressChanger } from './media-address.ts';
import { MAX_FILE_BYTES, type MediaFile } from './media.ts';

export interface MediaRenamingDeps {
  publisher: Publisher;
  files: ContentFiles;
  collections: Collections;
}

export interface NewMediaName {
  file: MediaFile;
  /** As the person typed it, with or without its ending. */
  typed: string;
  /** Every host that the site answers at. */
  hosts: Set<string>;
}

/** Gives a file of the media another name, and each entry and setting that shows it the new address. */
export class MediaRenaming {
  readonly #deps: MediaRenamingDeps;

  constructor(deps: MediaRenamingDeps) {
    this.#deps = deps;
  }

  /** Publishes everything together, and gives the new path of the file. */
  async rename(
    site: Site,
    { media, ...config }: SiteConfig & { media: Media },
    { file, typed, hosts }: NewMediaName,
    author: string,
  ): Promise<FilePath> {
    const path = renamed(file.path, typed);
    if (path === file.path) return path;
    const all = await this.#deps.files.all(site);
    if (all.some((other) => other.path === path)) {
      throw new SiteProblem(`There is already a file ${basename(path)} in that folder.`);
    }
    const change = addressChanger({
      path: media.address + file.path.slice(media.folder.length + 1),
      name: basename(path),
      hosts,
    });
    const collections = Object.values(config.collections).flatMap((one) => [one, trashOf(one)]);
    const texts = [
      ...(await this.#deps.collections.rewrite(site, collections.filter(isThere), change)),
      ...(await this.#changedSettings(site, config.settings, change)),
    ];
    const { content, version } = await this.#contentOf(site, file);
    const writes = [{ path, content }, ...texts];
    const deletions = [{ path: file.path, version }];
    await this.#deps.files.save(site, { writes, deletions }, author);
    return path;
  }

  async #changedSettings(
    site: Site,
    settings: string | undefined,
    change: (text: string) => string,
  ): Promise<FileWrite[]> {
    if (settings === undefined) return [];
    const path = settings as FilePath;
    const file = await this.#deps.files.read(site, path);
    if (file === undefined) return [];
    if (file.text === undefined) throw new SiteProblem(`${path} cannot be read, and can show it.`);
    const content = change(file.text);
    return content === file.text ? [] : [{ path, content, version: file.version }];
  }

  #contentOf(site: Site, { path, size }: MediaFile) {
    if (size > MAX_FILE_BYTES) {
      throw new SiteProblem('It is too large to rename here. A file can have 20 MB.');
    }
    return this.#deps.publisher.withWorkspace(site, async (root) => {
      const files = new WorkspaceFiles(root);
      const [content, version] = [await files.bytes(path), await files.versionOf(path)];
      if (content === undefined || version === undefined) {
        throw new SiteProblem('It was deleted in the meantime.');
      }
      return { content, version };
    });
  }
}

const isThere = <T>(value: T | undefined): value is T => value !== undefined;

/** The path with another name, as an upload would get it. The folder and the ending stay. */
function renamed(path: FilePath, typed: string): FilePath {
  const ending = extname(path);
  const text = typed.trim();
  const hasEnding = text.toLowerCase().endsWith(ending.toLowerCase());
  const name = fileNameFor(hasEnding ? text.slice(0, -ending.length) : text);
  const to = parseFilePath(`${dirname(path)}/${name}${ending}`);
  if (name === '' || to === undefined) {
    throw new SiteProblem('The name needs a letter or a digit.');
  }
  return to;
}
