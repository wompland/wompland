import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';

import { parseFilePath, type FilePath } from '../file-path.ts';
import type { Publisher } from '../publisher.ts';
import type { Media } from '../site-config.ts';
import { SiteProblem } from '../site-problem.ts';
import type { Site } from '../site.ts';
import { WorkspaceFiles } from '../workspace-files.ts';
import { fileNameFor } from './collections.ts';
import type { ContentFiles } from './content-files.ts';
import type { EntryContent } from './entry-text.ts';

export const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** The files that a person can add, and what they are to a browser. */
const MEDIA_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.pdf': 'application/pdf',
};

export interface MediaFile {
  path: FilePath;
  size: number;
  /** Where the site publishes it, such as `/uploads/2026/09/avatar.svg`. */
  address: string;
}

export interface Upload {
  /** What the file is called on the computer of the person. */
  name: string;
  content: Uint8Array;
}

/** The pictures and other files of a site, in the folder that `wompland.json` names. */
export class MediaLibrary {
  readonly #publisher: Publisher;
  readonly #files: ContentFiles;

  constructor({ publisher, files }: { publisher: Publisher; files: ContentFiles }) {
    this.#publisher = publisher;
    this.#files = files;
  }

  /** The newest month first. */
  async list(site: Site, media: Media): Promise<MediaFile[]> {
    const files = await this.#files.all(site);
    return files
      .filter(({ path }) => path.startsWith(`${media.folder}/`) && typeOf(path) !== undefined)
      .map(({ path, size }) => ({ path, size, address: addressOf(media, path) }))
      .toSorted((a, b) => b.path.localeCompare(a.path, 'en', { numeric: true }));
  }

  /** One file, a piece at a time, and its type. Whoever does not read it has to cancel it. Undefined when it is not a file of this library. */
  async open(site: Site, media: Media, name: string) {
    const path = parseFilePath(`${media.folder}/${name}`);
    const type = path && typeOf(path);
    if (path === undefined || type === undefined) return undefined;
    return this.#publisher.withWorkspace(site, async (root) => {
      const size = await new WorkspaceFiles(root).sizeOf(path);
      if (size === undefined) return undefined;
      // The open file stays the same when a build comes, so the browser can take its time.
      const file = createReadStream(join(root, path));
      await once(file, 'open');
      const content = Readable.toWeb(file) as ReadableStream<Uint8Array>;
      return { type, size, content };
    });
  }

  /** Publishes the files together, in a folder of this month. */
  async add(site: Site, media: Media, uploads: Upload[], author: string): Promise<MediaFile[]> {
    const month = new Date().toISOString().slice(0, 7).replace('-', '/');
    const taken = new Set<string>((await this.#files.all(site)).map(({ path }) => path));
    const writes = uploads.map(({ name, content }) => {
      refuse({ name, content });
      const path = freePath(`${media.folder}/${month}`, name, taken);
      taken.add(path);
      return { path, content };
    });
    await this.#files.save(site, { writes, deletions: [] }, author);
    return writes.map(({ path, content }) => ({
      path,
      size: content.byteLength,
      address: addressOf(media, path),
    }));
  }

  async remove(site: Site, media: Media, name: string, author: string): Promise<void> {
    const path = parseFilePath(`${media.folder}/${name}`);
    if (path === undefined || typeOf(path) === undefined) return;
    const version = await this.#publisher.withWorkspace(site, (root) =>
      new WorkspaceFiles(root).versionOf(path),
    );
    if (version === undefined) return;
    await this.#files.save(site, { writes: [], deletions: [{ path, version }] }, author);
  }
}

const typeOf = (path: string) => MEDIA_TYPES[extname(path).toLowerCase()];

export const isPicture = (path: string) => typeOf(path)?.startsWith('image/') ?? false;

/** Whether an entry names a file, in its text or in the lines at its top. */
export function isNamedIn({ data, body }: EntryContent, file: MediaFile, media: Media): boolean {
  // A person can write a space as it is, where the address has %20.
  const typed = media.address + file.path.slice(media.folder.length + 1);
  return [body, ...textsIn(data)]
    .map(withoutEscapes)
    .some((text) => text.includes(file.address) || text.includes(typed));
}

/** Every text in a value, once. YAML can have one value in many places. */
function textsIn(value: unknown, seen = new Set<unknown>()): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value !== 'object' || value === null || seen.has(value)) return [];
  seen.add(value);
  return Object.values(value).flatMap((part) => textsIn(part, seen));
}

/** Markdown writes the brackets in an address as `\\(` or `%28`, and the address of a file has them as they are. */
const withoutEscapes = (text: string) =>
  text
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .replaceAll('%28', '(')
    .replaceAll('%29', ')');

/** A path as a part of an address. */
export const inAddress = (path: string) => path.split('/').map(encodeURIComponent).join('/');

function addressOf({ folder, address }: Media, path: string): string {
  const name = path.slice(folder.length + 1);
  return address + inAddress(name);
}

function refuse({ name, content }: Upload): void {
  if (typeOf(name) === undefined) {
    const endings = Object.keys(MEDIA_TYPES).join(', ');
    throw new SiteProblem(`${name} cannot be added. Use a file that ends in ${endings}.`);
  }
  if (content.byteLength > MAX_FILE_BYTES) {
    throw new SiteProblem(`${name} is too large. A file can have 20 MB.`);
  }
}

function freePath(folder: string, name: string, taken: Set<string>): FilePath {
  const ending = extname(name).toLowerCase();
  const start = fileNameFor(name.slice(0, -ending.length)) || 'file';
  for (let count = 1; ; count++) {
    const path = parseFilePath(`${folder}/${start}${count === 1 ? '' : `-${count}`}${ending}`);
    if (path === undefined) throw new SiteProblem(`${name} is no name for a file.`);
    if (!taken.has(path)) return path;
  }
}
