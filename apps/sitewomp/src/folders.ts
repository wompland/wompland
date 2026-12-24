import { lstat, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { SiteProblem } from './site-problem.ts';
import type { SiteName } from './site.ts';

/** Where everything of a site is. A build can change only the workspace. */
export class Folders {
  readonly #data: string;
  readonly #workspaces: string;

  constructor({ dataDir, workspaceDir }: { dataDir: string; workspaceDir: string }) {
    this.#data = dataDir;
    this.#workspaces = workspaceDir;
  }

  workspace = (site: SiteName) => join(this.#workspaces, site);
  git = (site: SiteName) => join(this.#data, 'git', `${site}.git`);
  key = (site: SiteName) => join(this.#data, 'keys', site);
  releases = (site: SiteName) => join(this.#data, 'releases', site);
  knownHosts = () => join(this.#data, 'keys', 'known_hosts');

  async removeAll(site: SiteName): Promise<void> {
    const key = this.key(site);
    for (const path of [
      this.workspace(site),
      this.git(site),
      key,
      `${key}.pub`,
      this.releases(site),
    ]) {
      await rm(path, { recursive: true, force: true });
    }
  }
}

/**
 * Gives the folder at `path` in `root`. Throws when a part of it is a symbolic link, because a build
 * could have made one that leads to the files of SiteWomp.
 */
export async function realFolderIn(root: string, path = ''): Promise<string> {
  let folder = root;
  for (const part of ['', ...path.split('/')]) {
    folder = join(folder, part);
    const stats = await lstat(folder).catch(() => undefined);
    if (stats === undefined) throw new SiteProblem(`There is no folder ${path || 'for the site'}.`);
    if (!stats.isDirectory()) throw new SiteProblem(`${path || 'The site'} is not a folder.`);
  }
  return folder;
}

/**
 * Throws when a git repository is inside the site. Its settings can name a program, which the git of
 * SiteWomp would run next to the deploy keys. Git does not look into `ignored` and node_modules.
 */
export async function refuseNestedRepository(root: string, ignored: string): Promise<void> {
  const folders = [''];
  for (const folder of folders) {
    for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.name === '.git') {
        throw new SiteProblem(`The site has a git repository inside it, at ${path}. Remove it.`);
      }
      if (entry.isDirectory() && entry.name !== 'node_modules' && path !== ignored) {
        folders.push(path);
      }
    }
  }
}
