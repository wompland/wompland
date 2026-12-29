import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { realFolderIn, type Folders } from './folders.ts';
import { hashOfFile } from './hash.ts';
import { SiteProblem } from './site-problem.ts';
import type { ReleaseId, Site, SiteName } from './site.ts';

const KEPT = 5;
/** The time comes first, so the names sort from old to new. */
const RELEASE = /^\d{13}-[0-9a-f]{8}$/;

export interface ReleaseFile {
  /** Where the file is on the server. */
  location: string;
  size: number;
  etag: string;
}

/** The files of a release by their path in the site, such as `about/index.html`. */
export type ReleaseFiles = ReadonlyMap<string, ReleaseFile>;

/** The path in the site that the path of an address names. Undefined when it names none. */
export function decodePath(pathname: string): string | undefined {
  try {
    return decodeURIComponent(pathname.slice(1));
  } catch {
    return undefined;
  }
}

/** What visitors get and got. A build cannot change these files. */
export class Releases {
  readonly #folders: Folders;

  constructor(folders: Folders) {
    this.#folders = folders;
  }

  /** Copies the output folder of a site into a new release. */
  async add(site: SiteName, output: string): Promise<ReleaseId> {
    const from = await realFolderIn(this.#folders.workspace(site), output);
    const release = `${Date.now()}-${randomBytes(4).toString('hex')}` as ReleaseId;
    const folder = this.#folderOf(site, release);
    const partial = `${folder}.partial`;
    try {
      if ((await copyFiles(from, partial)) === 0) {
        throw new SiteProblem(`The build worked, but put nothing in ${output}.`);
      }
      await rename(partial, folder);
    } catch (error) {
      await rm(partial, { recursive: true, force: true });
      throw error;
    }
    return release;
  }

  /** From new to old. */
  async list(site: SiteName): Promise<ReleaseId[]> {
    const names = await readdir(this.#folders.releases(site)).catch(() => []);
    return names
      .filter((name) => RELEASE.test(name))
      .toSorted()
      .toReversed() as ReleaseId[];
  }

  /** The release with the id `wanted`, which can be anything that someone sent. */
  async find(site: SiteName, wanted: string): Promise<ReleaseId | undefined> {
    return (await this.list(site)).find((release) => release === wanted);
  }

  /** Whether visitors see an earlier release, because someone went back to it. */
  async wentBack({ name, liveRelease }: Pick<Site, 'name' | 'liveRelease'>): Promise<boolean> {
    const [newest] = await this.list(name);
    return newest !== liveRelease;
  }

  async files(site: SiteName, release: ReleaseId): Promise<ReleaseFiles> {
    const folder = this.#folderOf(site, release);
    const files = new Map<string, ReleaseFile>();
    for (const path of await filesIn(folder)) {
      const location = join(folder, path);
      const { size } = await stat(location);
      files.set(path, { location, size, etag: `"${await hashOfFile(location)}"` });
    }
    return files;
  }

  /** Deletes all but the newest releases, and never the live one. */
  async prune(site: SiteName, live: ReleaseId): Promise<void> {
    const old = (await this.list(site)).slice(KEPT).filter((release) => release !== live);
    for (const release of old) await rm(this.#folderOf(site, release), { recursive: true });
  }

  #folderOf(site: SiteName, release: ReleaseId): string {
    return join(this.#folders.releases(site), release);
  }
}

export const publishedAt = (release: ReleaseId) => new Date(Number(release.split('-')[0]));

async function filesIn(root: string, folder = ''): Promise<string[]> {
  const paths: string[] = [];
  for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) paths.push(...(await filesIn(root, path)));
    else if (entry.isFile()) paths.push(path);
    // A link could publish a file of SiteWomp itself.
    else throw new SiteProblem(`The output has ${path}, which is not a normal file.`);
  }
  return paths;
}

async function copyFiles(from: string, to: string): Promise<number> {
  const paths = await filesIn(from);
  for (const path of paths) {
    await mkdir(join(to, path, '..'), { recursive: true });
    await copyFile(join(from, path), join(to, path));
  }
  return paths.length;
}
