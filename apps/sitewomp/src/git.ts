import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { SiteProblem } from './site-problem.ts';

const run = promisify(execFile);
const TIMEOUT_MS = 60_000;
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;

/** The folder of a site is not its own, so nothing that a build leaves there may start a program. */
const SAFE = [
  'core.fsmonitor=false',
  'core.hooksPath=/dev/null',
  'submodule.recurse=false',
  'commit.gpgSign=false',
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

  async hasFiles(): Promise<boolean> {
    return this.#succeeds('rev-parse', '--verify', '--quiet', 'HEAD^{commit}');
  }

  /** Gets the newest commits of the remote, without changing the workspace. */
  async fetch(): Promise<void> {
    if (!(await this.hasFiles())) await this.#prepare();
    const branch = await this.#branch();
    await this.#git('fetch', '--no-tags', 'origin', `+refs/heads/${branch}:${tracking(branch)}`);
  }

  /** Whether the remote has commits that are not here, as far as the last fetch knows. */
  async isBehind(): Promise<boolean> {
    if (!(await this.hasFiles())) return true;
    return !(await this.#isAncestor(tracking(await this.#branch()), 'HEAD'));
  }

  /** Whether there are commits here that the remote does not have. */
  async isAhead(): Promise<boolean> {
    return !(await this.#isAncestor('HEAD', tracking(await this.#branch())));
  }

  /**
   * Brings the fetched commits into the workspace. Changes there that have no commit yet stay
   * without one. When both sides changed the same lines, it throws and changes nothing.
   */
  async bringIn(ignored: string): Promise<void> {
    const theirs = await this.#read('rev-parse', tracking(await this.#branch()));
    if (!(await this.hasFiles())) {
      await mkdir(this.#options.workspace, { recursive: true });
      await this.#git('reset', '--hard', theirs);
      return;
    }
    const head = await this.#read('rev-parse', 'HEAD');
    await this.#stage(ignored);
    const ours = await this.#commitTree(await this.#read('write-tree'), [head]);
    const newHead = (await this.#isAncestor(head, theirs))
      ? theirs
      : await this.#commitTree(await this.#merge(head, theirs), [head, theirs]);
    const files = await this.#merge(ours, theirs);
    await this.#git('read-tree', '-m', '-u', `${ours}^{tree}`, files);
    await this.#git('update-ref', 'HEAD', newHead);
  }

  /** Commits everything in the workspace, if anything changed. */
  async commit(author: string, ignored: string): Promise<void> {
    await this.#stage(ignored);
    const names = await this.#read('diff', '--cached', '--name-only', '-z', 'HEAD');
    const files = names.split('\0').filter(Boolean);
    if (files.length === 0) return;
    const message = files.length === 1 ? `Update ${files[0]}` : `Update ${files.length} files`;
    // Git reads a name up to the first `<`, and people choose their own names.
    const name = author.replaceAll(/[<>\n]/g, ' ').trim() || 'SiteWomp';
    const from = `${name} <${this.#options.email}>`;
    await this.#git('commit', '--quiet', '--author', from, '-m', message);
  }

  async push(): Promise<void> {
    await this.#git('push', 'origin', `HEAD:refs/heads/${await this.#branch()}`);
  }

  /** Starts the git folder on the branch that the remote names as its main one. */
  async #prepare(): Promise<void> {
    const { gitDir, workspace, remote } = this.#options;
    for (const folder of [gitDir, workspace]) await mkdir(folder, { recursive: true });
    await this.#git('init', '--quiet');
    await this.#git('config', 'remote.origin.url', remote);
    const answer = await this.#read('ls-remote', '--symref', 'origin', 'HEAD');
    const branch = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(answer)?.[1];
    if (branch === undefined) throw new SiteProblem('The repository has no commits yet.');
    await this.#git('symbolic-ref', 'HEAD', `refs/heads/${branch}`);
    await mkdir(join(gitDir, 'info'), { recursive: true });
  }

  async #stage(ignored: string): Promise<void> {
    const exclude = join(this.#options.gitDir, 'info', 'exclude');
    await writeFile(exclude, `node_modules/\n/${ignored}/\n`);
    await this.#git('add', '--all');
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
