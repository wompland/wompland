import { execFile } from 'node:child_process';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { log } from '@wompland/telemetry';

import { parseFilePath, type FilePath } from './file-path.ts';
import { SiteProblem } from './site-problem.ts';
import type { Starter } from './starter.ts';

const run = promisify(execFile);
/** The problem of a site whose repository is empty. The admin offers a starter for it. */
export const NO_COMMITS = 'The repository has no commits yet.';
const TIMEOUT_MS = 60_000;
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;

/** The folder of a site is not its own, so nothing that a build leaves there may start a program. */
const SAFE = [
  'core.fsmonitor=false',
  'core.hooksPath=/dev/null',
  'submodule.recurse=false',
  'commit.gpgSign=false',
  // The builder changes the owner of every file and back, and git would read them all again for that.
  'core.trustctime=false',
  // Git reads files below this size whole, which can be more than the memory of the container.
  'core.bigFileThreshold=16m',
].flatMap((setting) => ['-c', setting]);

export interface GitOptions {
  gitDir: string;
  workspace: string;
  remote: string;
  /** The command that git runs in place of `ssh`. */
  ssh: string;
  /** The email address of every commit. The repository can be public, so it is nobody's own. */
  email: string;
}

/** The history of one site. Its git folder is outside the workspace, where no build can change it. */
export class SiteGit {
  readonly #options: GitOptions;

  constructor(options: GitOptions) {
    this.#options = options;
  }

  /** Takes away the locks of a git that was stopped in the middle. Only for when none runs. */
  async unlock(): Promise<void> {
    const { gitDir } = this.#options;
    for (const folder of [gitDir, join(gitDir, 'refs')]) {
      const recursive = folder !== gitDir;
      const names = await readdir(folder, { recursive }).catch(() => []);
      for (const name of names) {
        // A git that outlived SiteWomp can have removed its own in the meantime.
        if (name.endsWith('.lock')) await rm(join(folder, name), { force: true });
      }
    }
  }

  async hasFiles(): Promise<boolean> {
    return this.#succeeds('rev-parse', '--verify', '--quiet', 'HEAD^{commit}');
  }

  /** Gets the newest commits of the remote, without changing the workspace. */
  async fetch(): Promise<void> {
    if (!(await this.hasFiles())) await this.#prepare();
    const branch = await this.#remoteBranch();
    if (branch === undefined) {
      if (!(await this.hasFiles())) throw new SiteProblem(NO_COMMITS);
      // Someone emptied the repository, so what is here has to go there again.
      await this.#git('update-ref', '-d', tracking(await this.#branch()));
      return;
    }
    await this.#follow(branch);
    await this.#git('fetch', '--no-tags', 'origin', `+refs/heads/${branch}:${tracking(branch)}`);
  }

  /** Whether the remote has commits that are not here, as far as the last fetch knows. */
  async isBehind(): Promise<boolean> {
    if (!(await this.hasFiles())) return true;
    const theirs = tracking(await this.#branch());
    if (!(await this.#succeeds('rev-parse', '--verify', '--quiet', theirs))) return false;
    return !(await this.#isAncestor(theirs, 'HEAD'));
  }

  /** Whether `commit` is in the history of the site. */
  async has(commit: string): Promise<boolean> {
    return this.#isAncestor(commit, 'HEAD');
  }

  /** Whether there are commits here that the remote does not have. */
  async isAhead(): Promise<boolean> {
    return !(await this.#isAncestor('HEAD', tracking(await this.#branch())));
  }

  /**
   * Pushes the files of the newest release of `starter` to an empty repository, as its first commit.
   * They come back as those of any other repository do, so nothing is here before the repository has
   * it. `configure` changes the files before that.
   */
  async pushStarter(
    starter: Starter,
    ignored: string,
    configure: () => Promise<void>,
  ): Promise<void> {
    await this.#prepare();
    if ((await this.hasFiles()) || (await this.#remoteBranch()) !== undefined) {
      throw new SiteProblem('The repository is not empty any more. Get its files instead.');
    }
    const { name } = starter;
    const version = await this.#fetchStarter(starter).catch((cause) => {
      log.error(`${name} could not be fetched`, cause);
      throw new SiteProblem(`SiteWomp could not get ${name}. Get the files to try again.`);
    });
    await this.#git('read-tree', '--reset', '-u', 'FETCH_HEAD');
    await configure();
    await this.#stage(ignored);
    const files = await this.#read('write-tree');
    const first = await this.#read('commit-tree', files, '-m', `Start from ${name} ${version}`);
    await this.#git('push', 'origin', `${first}:refs/heads/main`);
  }

  /**
   * Brings the fetched commits into the workspace. Changes there that have no commit yet stay
   * without one, and the answer is whether there are any. When both sides changed the same lines, it
   * throws and changes nothing. `willChange` runs before the first change.
   */
  async bringIn(ignored: string, willChange: () => void): Promise<boolean> {
    const theirs = await this.#read('rev-parse', tracking(await this.#branch()));
    if (!(await this.hasFiles())) {
      willChange();
      await this.#git('reset', '--hard', theirs);
      return false;
    }
    const head = await this.#read('rev-parse', 'HEAD');
    await this.#stage(ignored);
    const ours = await this.#commitTree(await this.#read('write-tree'), [head]);
    const newHead = (await this.#isAncestor(head, theirs))
      ? theirs
      : await this.#commitTree(await this.#merge(head, theirs), [head, theirs]);
    const files = await this.#merge(ours, theirs);
    await this.#refuseToOverwrite(ours, files);
    willChange();
    await this.#git('read-tree', '-m', '-u', `${ours}^{tree}`, files);
    await this.#git('update-ref', 'HEAD', newHead);
    return !(await this.#succeeds('diff', '--cached', '--quiet', 'HEAD'));
  }

  /** Commits everything in the workspace, if anything changed. */
  async commit(author: string, ignored: string): Promise<void> {
    await this.#stage(ignored);
    const files = await this.#paths('diff', '--cached', '--name-only', '-z', 'HEAD');
    if (files.length === 0) return;
    const message = files.length === 1 ? `Update ${files[0]}` : `Update ${files.length} files`;
    // Git reads a name up to the first `<`, and people choose their own names.
    const name = author.replaceAll(/[<>\n]/g, ' ').trim() || 'SiteWomp';
    const from = `${name} <${this.#options.email}>`;
    await this.#git('commit', '--quiet', '--author', from, '-m', message);
  }

  /** Every file of the site, also those that no commit has yet. */
  async files(ignored: string): Promise<FilePath[]> {
    await this.#ignore(ignored);
    const paths = await this.#paths(
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '--deduplicate',
      '-z',
    );
    return paths.toSorted().flatMap((path) => parseFilePath(path) ?? []);
  }

  async push(): Promise<void> {
    await this.#git('push', 'origin', `HEAD:refs/heads/${await this.#branch()}`);
  }

  /** Fetches the newest release of the starter, and gives its version. */
  async #fetchStarter({ repository, major }: Starter): Promise<string> {
    const tags = await this.#read('ls-remote', '--tags', '--refs', repository, `v${major}.*`);
    const version = newestVersion(tags);
    if (version === undefined) throw new Error(`${repository} has no release of version ${major}`);
    await this.#git('fetch', '--no-tags', '--depth', '1', repository, `refs/tags/v${version}`);
    return version;
  }

  /** The main branch of the remote. Undefined when nobody pushed to it yet. */
  async #remoteBranch(): Promise<string | undefined> {
    const answer = await this.#read('ls-remote', '--symref', 'origin', 'HEAD');
    return /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(answer)?.[1];
  }

  /** Follows the main branch of the remote, which can get another name. */
  async #follow(branch: string): Promise<void> {
    if (branch === (await this.#branch())) return;
    if (await this.hasFiles()) await this.#git('branch', '--move', branch);
    else await this.#git('symbolic-ref', 'HEAD', `refs/heads/${branch}`);
  }

  async #prepare(): Promise<void> {
    const { gitDir, workspace, remote } = this.#options;
    for (const folder of [join(gitDir, 'info'), workspace]) {
      // Closed from the start, because a build of another site can run now.
      await mkdir(folder, { recursive: true, mode: 0o700 });
    }
    await this.#git('init', '--quiet');
    await this.#git('config', 'remote.origin.url', remote);
  }

  async #stage(ignored: string): Promise<void> {
    await this.#ignore(ignored);
    await this.#git('add', '--all');
  }

  /** Keeps the output and the packages out of what git sees. */
  async #ignore(ignored: string): Promise<void> {
    const exclude = join(this.#options.gitDir, 'info', 'exclude');
    await writeFile(exclude, `node_modules/\n/${ignored}/\n`);
  }

  /** A file that the site ignores is in no commit, so git would replace it without a word. */
  async #refuseToOverwrite(ours: string, files: string): Promise<void> {
    const changes = ['--no-renames', '--name-only', '--diff-filter=A'];
    const added = await this.#paths('diff', ...changes, '-z', ours, files);
    if (added.length === 0) return;
    const ignored = await this.#paths('ls-files', '--others', '-z');
    const path = firstInTheWay(added, ignored);
    if (path === undefined) return;
    throw new SiteProblem(
      `The repository has a new file where the site has ${path}, which it ignores. Move or delete the one of the site, and then update again.`,
    );
  }

  /** Merges two commits apart from the workspace, and gives the files that come of it. */
  async #merge(ours: string, theirs: string): Promise<string> {
    const args = ['merge-tree', '--write-tree', '--name-only', '--no-messages', ours, theirs];
    try {
      return await this.#read(...args);
    } catch (error) {
      const { code, stdout } = error as { code?: unknown; stdout?: string };
      if (code !== 1) throw error;
      const files = (stdout ?? '').trim().split('\n').slice(1).join(', ');
      throw new SiteProblem(
        `Both the site and its repository changed the same lines, in ${files}. Make them equal in the repository or here, and then update again.`,
      );
    }
  }

  #commitTree(tree: string, parents: string[]): Promise<string> {
    const from = parents.flatMap((parent) => ['-p', parent]);
    return this.#read('commit-tree', tree, ...from, '-m', 'Merge the changes from the repository');
  }

  /** What a command with `-z` prints. */
  async #paths(...args: string[]): Promise<string[]> {
    return (await this.#read(...args)).split('\0').filter(Boolean);
  }

  async #branch(): Promise<string> {
    return this.#read('symbolic-ref', '--short', 'HEAD');
  }

  #isAncestor(older: string, newer: string): Promise<boolean> {
    return this.#succeeds('merge-base', '--is-ancestor', older, newer);
  }

  async #succeeds(...args: string[]): Promise<boolean> {
    return this.#git(...args).then(
      () => true,
      () => false,
    );
  }

  async #read(...args: string[]): Promise<string> {
    return (await this.#git(...args)).stdout.trimEnd();
  }

  #git(...args: string[]) {
    const { gitDir, workspace, ssh, email } = this.#options;
    return run('git', ['--git-dir', gitDir, '--work-tree', workspace, ...SAFE, ...args], {
      timeout: TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
      env: {
        PATH: process.env.PATH,
        LC_ALL: 'C',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_TERMINAL_PROMPT: '0',
        GIT_SSH_COMMAND: ssh,
        GIT_AUTHOR_NAME: 'SiteWomp',
        GIT_AUTHOR_EMAIL: email,
        GIT_COMMITTER_NAME: 'SiteWomp',
        GIT_COMMITTER_EMAIL: email,
      },
    });
  }
}

const tracking = (branch: string) => `refs/remotes/origin/${branch}`;

/** The newest version with a tag such as `v1.2.3`, of tags with one major version. Prereleases do not count. */
function newestVersion(tags: string): string | undefined {
  return [...tags.matchAll(/\trefs\/tags\/v(\d+\.(\d+)\.(\d+))$/gm)]
    .toSorted((a, b) => Number(a[2]) - Number(b[2]) || Number(a[3]) - Number(b[3]))
    .at(-1)?.[1];
}

/** The first of `existing` that is at the place of a new file, or of a folder that one needs. */
function firstInTheWay(added: string[], existing: string[]): string | undefined {
  const newFiles = new Set(added);
  const newFolders = new Set(added.flatMap(foldersOf));
  return existing.find(
    (path) =>
      newFiles.has(path) ||
      newFolders.has(path) ||
      foldersOf(path).some((folder) => newFiles.has(folder)),
  );
}

/** Such as `a` and `a/b` for `a/b/c.txt`. */
function foldersOf(path: string): string[] {
  const parts = path.split('/').slice(0, -1);
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'));
}
