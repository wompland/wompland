import type { FilePath } from './file-path.ts';
import { refuseNestedRepository } from './folders.ts';
import type { SiteGit } from './git.ts';
import type { Publisher } from './publisher.ts';
import { outputOf } from './site-config.ts';
import { SiteProblem } from './site-problem.ts';
import type { Site } from './site.ts';
import { WorkspaceFiles, type FileContent } from './workspace-files.ts';

export interface SiteEditorDeps {
  publisher: Publisher;
  gitOf: (site: Site) => SiteGit;
}

/** Changes that go live together. */
export interface Save {
  writes: FileWrite[];
  deletions: FileDeletion[];
}

export interface FileWrite {
  path: FilePath;
  content: string | Uint8Array;
  /** The version that this replaces. Undefined for a new file. */
  version?: string | undefined;
}

export interface FileDeletion {
  path: FilePath;
  version: string;
}

export interface ListedFile {
  path: FilePath;
  size: number;
}

/** Reads and changes the files of sites. Agents and the admin both do it here. */
export class SiteEditor {
  readonly #deps: SiteEditorDeps;

  constructor(deps: SiteEditorDeps) {
    this.#deps = deps;
  }

  /** Every file but those that git ignores, such as the output. */
  list(site: Site): Promise<ListedFile[]> {
    return this.#deps.publisher.withWorkspace(site, async (root) => {
      await refuseNestedRepository(root);
      const files = new WorkspaceFiles(root);
      const listed: ListedFile[] = [];
      for (const path of await this.#deps.gitOf(site).files(await outputOf(root))) {
        // Git still names a file that was deleted since the last commit, and it names links.
        const size = await files.sizeOf(path).catch(undefinedWhenNotNormal);
        if (size !== undefined) listed.push({ path, size });
      }
      return listed;
    });
  }

  read(site: Site, path: FilePath): Promise<FileContent> {
    return this.#deps.publisher.withWorkspace(site, (root) => new WorkspaceFiles(root).read(path));
  }

  /** Writes and deletes everything in `save`, and publishes that. Changes nothing when it throws a SiteProblem. */
  save(site: Site, save: Save, author: string): Promise<void> {
    refuseOverlaps(save);
    if (site.savedAt === 0) throw new SiteProblem('The site has no files yet.');
    return this.#deps.publisher.withWorkspace(site, async (root) => {
      const files = new WorkspaceFiles(root);
      await refuseOldVersions(files, save);
      // Before the files change, so that a crash still leads to a build. That waits for its turn.
      this.#deps.publisher.publish(site.name, author);
      for (const { path } of save.deletions) await files.remove(path);
      for (const { path, content } of save.writes) await files.write(path, content);
    });
  }
}

function undefinedWhenNotNormal(error: unknown): undefined {
  if (!(error instanceof SiteProblem)) throw error;
}

/** Nothing can be two things, or both a file and a folder. */
function refuseOverlaps({ writes, deletions }: Save): void {
  const paths = [...writes, ...deletions].map(({ path }) => path).toSorted();
  if (paths.length === 0) throw new SiteProblem('There is nothing to save.');
  const all = new Set<string>(paths);
  if (all.size < paths.length) throw new SiteProblem('A save can name each file only once.');
  for (const { path } of writes) {
    const inside = paths.find((other) => other.startsWith(`${path}/`));
    if (inside !== undefined) throw new SiteProblem(`${path} cannot be a file and hold ${inside}.`);
  }
}

async function refuseOldVersions(
  files: WorkspaceFiles,
  { writes, deletions }: Save,
): Promise<void> {
  const problems: string[] = [];
  for (const { path, version } of [...writes, ...deletions]) {
    const current = await files.versionOf(path);
    if (current === version) continue;
    if (current === undefined) problems.push(`${path} is not there any more.`);
    else if (version === undefined) problems.push(`${path} is already there.`);
    else problems.push(`${path} has changed since that version.`);
  }
  if (problems.length > 0) {
    throw new SiteProblem(`Nothing was saved. ${problems.join(' ')} Read it again first.`);
  }
}
