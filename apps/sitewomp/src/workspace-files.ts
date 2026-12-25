import { lstat, mkdir, readdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { FilePath } from './file-path.ts';
import { realFolderIn } from './folders.ts';
import { hashOfFile } from './hash.ts';
import { SiteProblem } from './site-problem.ts';

/** A longer file is not shown. */
export const MAX_TEXT_BYTES = 256 * 1024;

export interface FileContent {
  version: string;
  size: number;
  /** Undefined for a file that is not text, or is too long to show. */
  text: string | undefined;
}

/**
 * The files in the workspace of one site. Use it only while no build of the site runs, because it looks for
 * symbolic links first, and a build could put one there after that.
 */
export class WorkspaceFiles {
  readonly #root: string;

  constructor(root: string) {
    this.#root = root;
  }

  /** The size of a file in bytes, or undefined when there is none. */
  async sizeOf(path: FilePath): Promise<number | undefined> {
    const parts = path.split('/');
    for (let depth = 1; depth <= parts.length; depth++) {
      const part = parts.slice(0, depth).join('/');
      const stats = await lstat(join(this.#root, part)).catch(undefinedWhenMissing);
      if (stats === undefined) return undefined;
      if (depth === parts.length) {
        if (!stats.isFile()) throw new SiteProblem(`${path} is not a normal file.`);
        return stats.size;
      }
      if (!stats.isDirectory()) throw new SiteProblem(`${part} is not a folder.`);
    }
    return undefined;
  }

  /** The names of the normal files right in a folder. None when the folder is not there. */
  async namesIn(folder: string): Promise<string[]> {
    const isThere = await lstat(join(this.#root, folder)).catch(undefinedWhenMissing);
    if (isThere === undefined) return [];
    const entries = await readdir(await realFolderIn(this.#root, folder), { withFileTypes: true });
    return entries.filter((entry) => entry.isFile()).map(({ name }) => name);
  }

  /** Changes with the content of the file. Undefined when there is none. */
  async versionOf(path: FilePath): Promise<string | undefined> {
    const size = await this.sizeOf(path);
    return size === undefined ? undefined : hashOfFile(join(this.#root, path));
  }

  async read(path: FilePath): Promise<FileContent> {
    const size = await this.sizeOf(path);
    if (size === undefined) throw new SiteProblem(`There is no file ${path}.`);
    const location = join(this.#root, path);
    const text = size > MAX_TEXT_BYTES ? undefined : textIn(await readFile(location));
    return { version: await hashOfFile(location), size, text };
  }

  /** The whole file, whatever is in it. Undefined when there is none. */
  async bytes(path: FilePath): Promise<Buffer | undefined> {
    const size = await this.sizeOf(path);
    return size === undefined ? undefined : readFile(join(this.#root, path));
  }

  async write(path: FilePath, content: string | Uint8Array): Promise<void> {
    const location = join(this.#root, path);
    await mkdir(dirname(location), { recursive: true });
    await writeFile(location, content);
  }

  /** Deletes the folders too that this leaves empty, as git does. */
  async remove(path: FilePath): Promise<void> {
    await rm(join(this.#root, path));
    for (let folder = dirname(path); folder !== '.'; folder = dirname(folder)) {
      const wasEmpty = await rmdir(join(this.#root, folder)).then(
        () => true,
        () => false,
      );
      if (!wasEmpty) return;
    }
  }
}

function undefinedWhenMissing(error: NodeJS.ErrnoException): undefined {
  if (error.code !== 'ENOENT') throw error;
}

function textIn(bytes: Buffer): string | undefined {
  if (bytes.includes(0)) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
}
